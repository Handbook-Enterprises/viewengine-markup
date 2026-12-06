import { callTool, MCP_SERVER_VERSION, type ToolContent, type ToolSpec, toolsFor } from '@marklayer/agent-tools';
import { parseRoomRef } from '@marklayer/brand/links';
import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { nanoid } from 'nanoid';
import { z } from 'zod/mini';
import { ownedStore } from './auth/store';
import type { Env, WaitUntil } from './env';
import { agentIdentityFrom, openRoom } from './lock/gate';
import { describedSchema, loadRoom, mcpSession, type PageSettings } from './mcp';
import { captureServer } from './posthog';
import { createPreviewRoom } from './preview';
import { annotationStore } from './store';
import { publicToolName, publicToolText } from './tool-names';

/**
 * The account-wide MCP endpoint, `/mcp`.
 *
 * `/s/:id/mcp` is one board per URL and needs no sign-in, because the share id
 * is the access token. This one sits behind OAuth (see oauth.ts), knows who the
 * agent is acting for, and so can list that person's saved boards and open new
 * ones. Every per-board tool is served here too, with a `room` argument naming
 * the board instead of the URL doing it.
 */

type McpEnv = PageSettings &
  Pick<Env['Bindings'], 'DB' | 'ANNOTATION_ROOM' | 'UPLOAD_BUDGET' | 'POSTHOG_KEY' | 'POSTHOG_HOST'>;

/** What the OAuth grant carries into every `/mcp` request, set in oauth.ts. */
export interface McpProps {
  userId: string;
  email: string;
}

const text = ({ value, isError = false }: { value: unknown; isError?: boolean }): ToolContent => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

const ROOM_PROPERTY = {
  type: 'string',
  description: 'The board: a share link like https://markup.viewengine.dev/s/abc123, or the bare id abc123.',
};

/** A per-board tool's schema with the `room` argument added and required. */
function withRoom(schema: ToolSpec['inputSchema']): ToolSpec['inputSchema'] {
  return {
    ...schema,
    properties: { room: ROOM_PROPERTY, ...(schema.properties ?? {}) },
    required: ['room', ...(schema.required ?? [])],
  };
}

const roomArgs = z.looseObject({ room: z.optional(z.unknown()) });
const createBoardArgs = z.object({ url: z.string() });

/** An http(s) page to open a board on, or null. */
function boardUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function buildAccountServer({
  env,
  ctx,
  props,
  apiBase,
  agentId,
  session,
}: {
  env: McpEnv;
  ctx: WaitUntil;
  props: McpProps;
  apiBase: string;
  agentId: string;
  session: string;
}): McpServer {
  const server = new McpServer({ name: 'viewengine-markup', version: MCP_SERVER_VERSION });
  const shareUrl = (id: string) => `${apiBase}/s/${id}`;
  const user = { id: props.userId, email: props.email };

  server.registerTool(
    'markup_list_boards',
    {
      description:
        'List the boards saved to your account, newest first, with each share link. Pass a link or id as `room` to the other tools.',
      inputSchema: describedSchema({ type: 'object', additionalProperties: false, properties: {} }),
    },
    async (): Promise<ToolContent> => {
      const links = await ownedStore(env.DB).listAnnotations(props.userId);
      return text({ value: links.map((link) => ({ ...link, link: shareUrl(link.id) })) });
    },
  );

  server.registerTool(
    'markup_create_board',
    {
      description:
        'Open a new board on a public web page, saved to your account. Returns the share link to send to reviewers and to pass as `room`.',
      inputSchema: describedSchema({
        type: 'object',
        additionalProperties: false,
        required: ['url'],
        properties: { url: { type: 'string', description: 'The page to review, e.g. https://example.com/pricing.' } },
      }),
    },
    async (args: unknown): Promise<ToolContent> => {
      const parsed = createBoardArgs.safeParse(args);
      const url = parsed.success ? boardUrl(parsed.data.url) : null;
      if (!url) return text({ value: '`url` must be an http(s) URL.', isError: true });
      const id = nanoid();
      const created = await annotationStore(env.DB).create({ id, ops: [], url, width: null, expiresAt: null });
      if (!created) return text({ value: 'Could not create the board.', isError: true });
      await ownedStore(env.DB).claimAnnotation({ id, ownerId: props.userId });
      return text({ value: { id, url, link: shareUrl(id) } });
    },
  );

  for (const tool of toolsFor('http')) {
    // Makes a room rather than working one, so it takes no `room`.
    const needsRoom = tool.name !== 'marklayer_share_preview';
    server.registerTool(
      publicToolName(tool.name),
      {
        description: publicToolText(tool.description),
        inputSchema: describedSchema(needsRoom ? withRoom(tool.inputSchema) : tool.inputSchema),
        annotations: tool.annotations,
      },
      async (args: unknown): Promise<ToolContent> => {
        const started = Date.now();
        let answered: ToolContent | null = null;
        try {
          answered = await runTool({ tool, args, needsRoom });
        } finally {
          captureServer(env, ctx, 'mcp_tool_called', {
            tool: tool.name,
            ok: answered !== null && !answered.isError,
            duration_ms: Date.now() - started,
          });
        }
        return answered ?? text({ value: `unknown tool: ${tool.name}`, isError: true });
      },
    );
  }

  // The OAuth bearer token is not a room password: an empty header set keeps the
  // door from counting it as a wrong guess, and the user's own rooms open by ownership.
  const noPassword = new Headers();

  const createPreview: Parameters<typeof callTool>[0]['createPreview'] = (request) =>
    createPreviewRoom({ env, request, agentId, origin: apiBase, headers: noPassword });

  async function runTool({
    tool,
    args,
    needsRoom,
  }: {
    tool: ToolSpec;
    args: unknown;
    needsRoom: boolean;
  }): Promise<ToolContent | null> {
    if (!needsRoom) return callTool({ name: tool.name, args, room: null, apiBase, createPreview });
    const parsed = roomArgs.safeParse(args ?? {});
    const { room: ref, ...rest } = parsed.success ? parsed.data : {};
    const id = typeof ref === 'string' ? parseRoomRef(ref) : null;
    if (!id) return text({ value: '`room` must be a share link or board id.', isError: true });
    const door = await openRoom({ env, id, headers: noPassword, ctx, user });
    // A strong id with no row yet passes, as on `/s/:id/mcp`: the room comes into being on its first write.
    if (!door.ok) return text({ value: `Cannot open board ${id}: ${door.reason}.`, isError: true });
    const room = await loadRoom({
      stub: door.stub,
      roomId: id,
      agentId,
      session,
      env,
      readOnly: false,
      as: { userId: props.userId },
    });
    return callTool({ name: tool.name, args: rest, room, apiBase, createPreview });
  }

  return server;
}

export async function handleAccountMcpRequest({
  request,
  env,
  ctx,
  props,
}: {
  request: Request;
  env: McpEnv;
  ctx: WaitUntil;
  props: McpProps;
}): Promise<Response> {
  const url = new URL(request.url);
  const { session, minted } = await mcpSession(request);
  if (minted) captureServer(env, ctx, 'mcp_room_connected', { transport: 'account' });
  const server = buildAccountServer({
    env,
    ctx,
    props,
    apiBase: url.origin,
    agentId: agentIdentityFrom(url.searchParams.get('agent') ?? undefined),
    session,
  });
  // Stateless, like the per-board endpoint: nothing is held between requests.
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  await server.connect(transport);
  const response = await transport.handleRequest(request);
  if (!minted) return response;
  const named = new Response(response.body, response);
  named.headers.set('Mcp-Session-Id', session);
  return named;
}
