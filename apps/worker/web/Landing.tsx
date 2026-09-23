import { CommentPopover } from '@ext/components/CommentPopover';
import { InspectorLayer } from '@ext/components/InspectorLayer';
import { Toasts } from '@ext/components/Toasts';
import { Toolbar } from '@ext/components/Toolbar';
import { comments as commentsComputed, selections } from '@ext/lib/ops';
import { color, lineWidth } from '@ext/lib/prefs';
import { makeTextOp } from '@ext/lib/text-op';
import { activeTool, isDrawingTool } from '@ext/lib/tool-state';
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { frameViewport } from './iframeOverlay';
import { FakeCursors } from './landing/FakeCursors';
import { HeroSource } from './landing/HeroSource';
import { embedInView } from './landing/landing-state';
import { useLandingCanvas } from './landing/useLandingCanvas';
import { useLandingSelection } from './landing/useLandingSelection';
import { useLandingShortcuts } from './landing/useLandingShortcuts';
import { Logo, TextInputOverlay } from './shared';
import { commentPopover, selectionPopover, textInput } from './ui-state';
import { pushDeviceOp } from './viewer-state';
import { WebCommentPin } from './WebCommentPin';
import { WebSelectionHighlight } from './WebSelectionHighlight';
import { WebSelectionPopover } from './WebSelectionPopover';

/** Words that break as one: `text-balance` knows nothing of sentences. Still wraps inside when the screen is narrower. */
function Phrase({ children }: { children: ComponentChildren }) {
  return <span class="inline-block">{children}</span>;
}

/**
 * True while the top of the hero is still on screen, so the nav can sit bare
 * on the sky and turn back into the glass bar once the page has scrolled. An
 * observer on a 200px sentinel at the hero's top, not a scroll listener: the
 * sentinel's own height is the scroll distance the bare bar lasts for.
 */
function useOverSky() {
  const over = useSignal(true);
  useEffect(() => {
    const el = document.getElementById('lp-sky-top');
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry) over.value = entry.isIntersecting;
    });
    io.observe(el);
    return () => io.disconnect();
  }, [over]);
  return over;
}

/**
 * The landing page, which is also a live board: every mark on the first screen
 * is a real op on the real op stream, drawn with the product's own canvas and
 * toolbar. Self-hosted as ViewEngine Markup, it is the tool alone: upstream's
 * marketing sections, install asks and footer are left out.
 *
 * The behaviour that makes that true lives in `./landing` — the drawing engine,
 * the keyboard layer, the seeded pin, uploads and presence each as one hook — so
 * what is left here is the composition.
 */
export function Landing() {
  const { canvasRef, onDown } = useLandingCanvas();
  useLandingShortcuts();
  useLandingSelection();
  const overSky = useOverSky();

  const tool = activeTool.value;
  const showCanvas = isDrawingTool(tool) && tool !== 'comment' && tool !== 'text' && tool !== 'selection';
  const showTextCursor = tool === 'text';
  const showCommentCursor = tool === 'comment';
  const comments = commentsComputed.value;

  return (
    <>
      {/* The board. Every mark on the first screen is real: the canvas, the
          toolbar and the strokes are the product's own, on its real op stream. */}
      <div class="ml-force-light lp-voice relative min-h-screen overflow-x-clip lp-board">
        {/* Glass, sticky, and on the frame's rails. */}
        <header
          class="lp-nav sticky top-0 z-2147483647"
          data-away={embedInView.value ? 'true' : undefined}
          data-over-sky={overSky.value ? 'true' : undefined}
        >
          <nav class="mx-auto flex h-14 w-full max-w-page items-center justify-between gap-6 px-6 sm:px-10">
            <a href="/" class="flex items-center gap-2 no-underline">
              <Logo size={26} />
              <span class="font-ui text-lede font-semibold tracking-brand text-ml-fg">ViewEngine Markup</span>
            </a>
          </nav>
        </header>

        <main>
          <div class="mx-auto w-full max-w-page px-6 sm:px-10">
            {/* The hero owns the fold: nav plus this section is exactly one screen.
                `--lp-lift` (style.css, beside `.lp-sky`) spends a tall screen's spare height above the copy. */}
            <section class="relative isolate flex min-h-[calc(100svh-3.5rem)] flex-col items-center justify-start pt-[calc(clamp(96px,11vw,150px)+var(--lp-lift))] [@media(max-height:820px)]:pt-24 pb-20 text-center sm:pb-40">
              {/* The sky: a dusk ridge behind the nav and the white headline, running the
                  width of the page and dissolving into white before the URL field. */}
              <div id="lp-sky-top" class="pointer-events-none absolute inset-x-0 top-0 h-[200px]" aria-hidden="true" />
              <div class="lp-sky -z-1" aria-hidden="true">
                <img
                  src="/hero-dusk.webp"
                  srcset="/hero-dusk-sm.webp 1300w, /hero-dusk.webp 2600w"
                  sizes="100vw"
                  width={2600}
                  height={1130}
                  alt=""
                  decoding="async"
                  fetchpriority="high"
                />
              </div>
              {/* The demo cursors belong to the fold and scroll away with it. */}
              <FakeCursors />

              {/* Two explicit lines, no `text-balance`. On the sky: white type. */}
              <h1 class="lp-display lp-fade-up lp-on-sky text-hero text-white" style={{ animationDelay: '0.05s' }}>
                <span class="block">Mark up any page.</span>
                <span class="block">Share one link.</span>
              </h1>

              <p
                class="lp-fade-up mt-6 max-w-[56ch] text-intro text-white/80 text-balance"
                style={{ animationDelay: '0.1s' }}
              >
                <Phrase>Paste a URL, draw and comment on the live page,</Phrase>{' '}
                <Phrase>then send the link to your team or client.</Phrase>{' '}
                <Phrase>No account needed to review.</Phrase>
              </p>

              <HeroSource />

              {/* Without this line, strangers' cursors over the copy read as a
                  rendering fault. Sits above the docked toolbar, on its centre line. */}
              <div
                class="lp-fade-up pointer-events-none absolute inset-x-0 bottom-6 hidden justify-center px-6 sm:flex sm:bottom-27"
                style={{ animationDelay: '0.3s' }}
              >
                <p class="m-0 text-ui text-ml-fg/60">
                  This page is a live board. <span class="text-ml-fg">Pick a tool below and draw.</span>
                </p>
              </div>
            </section>
          </div>
        </main>

        {/* Comment overlay: absolute, spanning the document, with `scrollY` held at 0 like the canvas
            below. A `fixed` layer needed `window.scrollY` read at render, which goes stale on scroll
            because nothing re-renders it, so pins froze at a viewport offset. */}
        <div
          class="absolute inset-0 z-2147483646 overflow-hidden"
          style={{
            pointerEvents: showCommentCursor ? 'auto' : 'none',
            cursor: showCommentCursor ? 'crosshair' : 'default',
          }}
          onClick={(e) => {
            if (tool !== 'comment') return;
            commentPopover.value = { x: e.clientX, y: e.clientY + (window.scrollY || 0) };
          }}
        >
          {comments.map((c) => (
            <WebCommentPin key={c.id} op={c} scrollY={0} />
          ))}
          {commentPopover.value && (
            <CommentPopover
              at={{ x: commentPopover.value.x, y: commentPopover.value.y }}
              anchorAt={{ x: commentPopover.value.x, y: commentPopover.value.y }}
              capture={() => ({ captureViewport: frameViewport(null) })}
              push={pushDeviceOp}
              onClose={() => {
                commentPopover.value = null;
              }}
            />
          )}
        </div>

        {/* Selection highlights. A hovered or held card steps up to the comment
            layer's z and wins on DOM order, or the pins and canvas cover it. */}
        <div
          class="absolute inset-0 z-2147483645 pointer-events-none overflow-hidden
                 has-[[data-marker]:hover]:z-2147483646 has-[[data-held]]:z-2147483646"
        >
          {selections.value.map((op) => (
            <WebSelectionHighlight key={op.id} op={op} scrollY={0} />
          ))}
        </div>
        {selectionPopover.value && (
          <WebSelectionPopover
            {...selectionPopover.value}
            onClose={() => {
              selectionPopover.value = null;
            }}
          />
        )}

        <div
          class="absolute inset-0 z-2147483646"
          style={{ pointerEvents: showTextCursor ? 'auto' : 'none', cursor: showTextCursor ? 'text' : 'default' }}
          onClick={(e) => {
            if (tool !== 'text') return;
            textInput.value = { x: e.clientX, y: e.clientY + (window.scrollY || 0) };
          }}
        />
        {textInput.value && (
          <TextInputOverlay
            x={textInput.value.x}
            y={textInput.value.y}
            scrollY={0}
            onCommit={(text) => {
              if (text && textInput.value) {
                pushDeviceOp(
                  makeTextOp({
                    text,
                    ...textInput.value,
                    color: color.value,
                    lineWidth: lineWidth.value,
                    viewport: { width: window.innerWidth, height: window.innerHeight },
                  }),
                );
              }
              textInput.value = null;
            }}
          />
        )}

        <canvas
          ref={canvasRef}
          onPointerDown={onDown}
          class="absolute inset-x-0 top-0 z-2147483645"
          style={{
            height: '100%',
            touchAction: 'none',
            pointerEvents: showCanvas ? 'auto' : 'none',
            cursor: showCanvas ? 'crosshair' : 'default',
          }}
        />

        <InspectorLayer />

        {/* Steps aside while the demo window fills the screen: its own toolbar
            is the one to use there, and two identical bars stacked at the
            bottom edge read as a rendering fault. */}
        <div class="lp-toolbar-in hidden sm:block z-2147483647" data-away={embedInView.value ? 'true' : undefined}>
          <Toolbar />
        </div>

        <Toasts offset="below-bar" />
      </div>
    </>
  );
}
