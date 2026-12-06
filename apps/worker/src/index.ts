import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { HSTS } from '@marklayer/brand';
import type { Context } from 'hono';
import { Hono } from 'hono/tiny';
import { RELAY_PREFIX } from '../shared/posthog-relay-path';
import { handleAccountMcpRequest, type McpProps } from './account-mcp';
import { agentSurface } from './agent-surface';
import { api } from './api';
import { auth } from './auth';
import { scheduled } from './cron';
import type { Env } from './env';
import { hostedPageRoutes } from './hosted-page';
import { slackRoutes } from './integrations/slack-routes';
import { handleAuthorize } from './oauth';
import { ogRoutes } from './og-routes';
import { relayToPosthog } from './posthog-relay';
import { proxy } from './proxy';
import { rooms } from './rooms';
import { sharePages } from './share-pages';
import { shellResponse } from './shell';
import { sitePages } from './site-pages';
import { uploadRoutes } from './upload-routes';

export { AnnotationRoom } from './annotation-room';
export { UploadBudget } from './upload-budget-object';

const app = new Hono<Env>();

// HSTS (Cloudflare Security Insights: "Domains without HSTS"). TLS terminates
// at the Cloudflare edge, so the worker never sees plaintext requests — the
// HTTP→HTTPS redirect belongs at the zone level ("Always Use HTTPS"), not here.
// 2-year max-age with includeSubDomains + preload meets the hstspreload.org
// submission threshold.
// Self-hosted deployment (markup.viewengine.dev) stays out of search indexes.
// Asset-served pages get the same header from apps/site/public/_headers.
const ROBOTS = 'noindex, nofollow';
app.use('*', async (c, next) => {
  await next();
  // Skip 101 WebSocket upgrades — their headers are locked. Header objects from
  // upstream fetches (proxy, assets) can be immutable, so rebuild on failure.
  if (c.res.status !== 101) {
    try {
      c.res.headers.set('Strict-Transport-Security', HSTS);
      c.res.headers.set('X-Robots-Tag', ROBOTS);
    } catch {
      const headers = new Headers(c.res.headers);
      headers.set('Strict-Transport-Security', HSTS);
      headers.set('X-Robots-Tag', ROBOTS);
      c.res = new Response(c.res.body, { status: c.res.status, statusText: c.res.statusText, headers });
    }
  }
});

app.route('/api', api);

app.route('/', sharePages);

app.route('/', ogRoutes);

app.route('/', rooms);

app.route('/', uploadRoutes);
app.route('/', hostedPageRoutes);

app.all(`${RELAY_PREFIX}/*`, (c) => relayToPosthog({ req: c.req.raw, host: c.env.POSTHOG_HOST, ctx: c.executionCtx }));

app.route('/', agentSurface);
app.route('/', sitePages);

app.route('/auth', auth);

// OAuth consent for the account-wide `/mcp`. The provider below owns every other
// OAuth path (discovery, /oauth/token, /oauth/register) and `/mcp` itself.
app.all('/authorize', (c) => handleAuthorize({ request: c.req.raw, env: c.env }));

app.route('/integrations/slack', slackRoutes);

// The dashboard is its own bundle (app.html), so `/app` resolves from the asset
// layer — but `/app/links` does not, and an unmatched path falls through to the
// proxy catch-all, which would try to fetch it as a remote URL. Serve the same
// shell for every path under /app and let the client router read the rest.
// `/app`, not `/app.html`: the asset layer redirects the extension away.
const appShell = (c: Context<Env>) => shellResponse({ env: c.env, url: c.req.url, path: '/app' });
app.get('/app', appShell);
app.get('/app/*', appShell);

// Proxy + catch-all (must be last)
app.route('/', proxy);

const oauth = new OAuthProvider<Env['Bindings']>({
  apiRoute: '/mcp',
  apiHandler: {
    fetch: (request, env, ctx) =>
      handleAccountMcpRequest({ request, env, ctx, props: (ctx as ExecutionContext & { props: McpProps }).props }),
  },
  defaultHandler: { fetch: (request, env, ctx) => app.fetch(request, env, ctx) },
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/oauth/token',
  clientRegistrationEndpoint: '/oauth/register',
  clientIdMetadataDocumentEnabled: true,
  scopesSupported: ['mcp'],
  // A login lasts until it is revoked (`markup logout`, or revoking the grant):
  // refresh tokens still rotate on every use, they just never time out, and a
  // self-registered client (Claude Code, Cursor) is not dropped after 90 days.
  refreshTokenTTL: undefined,
  clientRegistrationTTL: undefined,
  resourceMetadata: { scopes_supported: ['mcp'], resource_name: 'ViewEngine Markup' },
});

export default {
  fetch: (request: Request, env: Env['Bindings'], ctx: ExecutionContext) => oauth.fetch(request, env, ctx),
  scheduled,
};
