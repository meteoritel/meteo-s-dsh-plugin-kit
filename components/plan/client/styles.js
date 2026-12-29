export const styles = `
.meteo-plan {
  --mp-line: var(--dsw-alias-border-l1, color-mix(in srgb, var(--dsw-alias-label-secondary) 18%, transparent));
  --mp-line-strong: var(--dsw-alias-border-l2, color-mix(in srgb, var(--dsw-alias-label-secondary) 34%, transparent));
  --mp-soft: color-mix(in srgb, var(--dsw-alias-bg-base) 96%, var(--dsw-alias-label-secondary) 4%);
  --mp-hover: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
  --mp-accent: var(--dsw-alias-state-business-primary);
  --mp-tint: color-mix(in srgb, var(--mp-accent) 10%, transparent);
  --mp-code-bg: color-mix(in srgb, var(--dsw-alias-bg-base) 92%, var(--dsw-alias-label-secondary) 8%);
  --mp-mark: color-mix(in srgb, var(--mp-accent) 18%, transparent);
  --mp-shadow: 0 12px 32px color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent),
    0 2px 8px color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
  --mp-mono: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.meteo-plan *,
.meteo-plan *::before,
.meteo-plan *::after { box-sizing: border-box }

.meteo-plan :is(button, input, textarea, select) {
  font: inherit;
  color: inherit;
  max-width: 100%;
}

.meteo-plan button {
  border: 0;
  background: transparent;
  cursor: pointer;
  overflow-wrap: anywhere;
  transition: background .15s ease, color .15s ease, border-color .15s ease, opacity .15s ease;
}

.meteo-plan button:disabled { opacity: .4; cursor: not-allowed }
.meteo-plan :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px }
.meteo-plan small { color: var(--dsw-alias-label-secondary) }
.meteo-plan [role='alert'] { color: var(--dsw-alias-state-error-primary) }
.meteo-plan summary { cursor: pointer; list-style: none }
.meteo-plan summary::-webkit-details-marker { display: none }

/* Plan document entry: matches the host's transcript plan card. */
.meteo-plan.mp-entry {
  container-type: inline-size;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  width: 100%;
  min-height: 60px;
  padding: 10px 12px;
  margin: 0;
  border: 0.5px solid var(--mp-line);
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-alias-card-fill, var(--mp-soft));
  color: var(--dsw-alias-label-primary);
  text-align: start;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease;
}
@media (hover: hover) {
  .meteo-plan.mp-entry:hover { background: var(--dsw-alias-card-fill-hover, var(--mp-hover)); border-color: var(--mp-line-strong) }
}
.meteo-plan.mp-entry:is(:active, [aria-current='true'], [data-menu-open='true']) {
  border-color: color-mix(in srgb, var(--mp-accent) 48%, var(--mp-line));
  background: color-mix(in srgb, var(--mp-accent) 6%, var(--dsw-alias-card-fill, var(--mp-soft)));
  box-shadow: inset 3px 0 var(--mp-accent);
}
.meteo-plan.mp-entry:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary))); outline-offset: 3px }
.mp-entry-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 0.5px solid var(--mp-line);
  border-radius: 10px;
  background: var(--dsw-alias-card-tile-fill, var(--mp-tint));
  color: var(--dsw-alias-link, var(--dsw-alias-brand-primary));
}
.mp-entry-body { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0 }
.mp-entry-title { font-size: 13px; font-weight: 500; line-height: 20px; white-space: normal; overflow-wrap: anywhere }
.mp-entry-desc { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11px; line-height: 16px; white-space: normal }
@container (max-width: 220px) { .mp-entry-body + .mp-entry-open { display: none } }
@container (max-width: 120px) { .mp-entry-icon { display: none } }
.mp-entry-open {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 4px 8px;
  border: 0.5px solid var(--dsw-alias-border-l3, var(--mp-line-strong));
  border-radius: var(--dsw-radius-sm, 6px);
  background: var(--dsw-alias-button-floating-fill, var(--dsw-alias-bg-base));
  font-size: 12px;
  line-height: 18px;
}

/* Review tab */
.mp-tab {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  container: mp-tab / inline-size;
  overflow: auto;
  background: var(--dsw-alias-bg-base);
}
.mp-placeholder { margin: 0; padding: 24px; color: var(--dsw-alias-label-secondary); font-size: 14px }
.mp-alerts {
  flex: none;
  margin: 12px 24px 0;
  padding: 8px 12px;
  border-left: 3px solid var(--dsw-alias-state-error-primary);
  border-radius: 6px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent);
  font-size: 12px;
}
.mp-alerts p { margin: 2px 0 }

/* Reader */
.mp-viewer { position: relative; display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; min-height: 240px; container: mp-viewer / inline-size }
.mp-toolbar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px 24px 4px }
.mp-toolbar-extra { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; margin-left: auto }
.mp-view-switch { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--mp-soft) }
.meteo-plan .mp-tool-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
}
.meteo-plan .mp-tool-button.mp-active { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font-weight: 600; box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent) }
.meteo-plan .mp-tool-button:enabled:hover { color: var(--dsw-alias-label-primary); background: var(--mp-hover) }
.mp-history { position: relative }
.mp-history-list {
  position: absolute;
  z-index: 14;
  top: 32px;
  right: 0;
  width: min(340px, 80vw);
  max-height: 50vh;
  overflow: auto;
  padding: 8px;
  border: 0.5px solid var(--mp-line-strong);
  border-radius: 10px;
  background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-base));
  box-shadow: var(--mp-shadow);
}
.mp-history-item { padding: 2px 0 }
.mp-history-item summary { padding: 5px 6px; border-radius: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px }
.mp-history-item summary:hover { color: var(--dsw-alias-label-primary); background: var(--mp-hover) }
.mp-history-item p { margin: 4px 0; font-size: 12px; white-space: pre-wrap }

.mp-paper {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 16px max(24px, calc((100% - 860px) / 2)) 24px;
  border: 0;
  border-radius: 0;
  background: transparent;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scroll-padding-block: 12px;
  user-select: text;
}
.mp-paper.mp-source { padding: 8px max(16px, calc((100% - 900px) / 2)) 24px }

/* GitHub-flavored Markdown */
.mp-markdown { font-size: 14px; line-height: 1.75 }
.mp-markdown > :first-child,
.mp-markdown > .mp-block:first-child > :first-child { margin-top: 0 !important }
.mp-markdown > :last-child,
.mp-markdown > .mp-block:last-child > :last-child { margin-bottom: 0 !important }
.mp-markdown :is(h1, h2, h3, h4, h5, h6) {
  margin: 1.5em 0 .55em;
  color: var(--dsw-alias-label-primary);
  font-weight: 650;
  line-height: 1.35;
}
.mp-markdown h1 { margin-top: .2em; font-size: 1.75em; font-weight: 700; letter-spacing: -.01em }
.mp-markdown h2 { margin-top: 1.8em; font-size: 1.3em }
.mp-markdown h3 { font-size: 1.1em }
.mp-markdown h4 { font-size: 1em }
.mp-markdown h5 { font-size: .92em; color: var(--dsw-alias-label-secondary) }
.mp-markdown h6 { font-size: .88em; color: var(--dsw-alias-label-secondary) }
.mp-markdown p { margin: .75em 0 }
.mp-markdown :is(ul, ol) { margin: .75em 0; padding-left: 1.5em }
.mp-markdown ul { list-style: disc }
.mp-markdown ol { list-style: decimal }
.mp-markdown li { margin: .3em 0 }
.mp-markdown li > :is(ul, ol) { margin: .35em 0 }
.mp-markdown li::marker { color: var(--dsw-alias-label-secondary) }
.mp-markdown li > p { margin: .4em 0 }
.mp-markdown li .mp-block { margin: 0 }
.mp-markdown li .mp-block > p { margin: .4em 0 }
.mp-markdown li > .mp-block:first-child > :first-child { margin-top: 0 !important }
.mp-markdown li > .mp-block:last-child > :last-child { margin-bottom: 0 !important }
.mp-markdown li.mp-task-item { position: relative; list-style: none }
.mp-markdown li.mp-task-item > input[type='checkbox'] {
  position: absolute;
  left: -1.4em;
  top: .42em;
  margin: 0;
  accent-color: var(--dsw-alias-brand-primary);
}
.mp-markdown blockquote {
  margin: 1em 0;
  padding: 0 0 0 1em;
  border-left: 3px solid var(--mp-line-strong);
  color: var(--dsw-alias-label-secondary);
}
.mp-markdown blockquote .mp-block > p { margin: .55em 0 }
.mp-markdown blockquote .mp-block:first-child > :first-child { margin-top: 0 !important }
.mp-markdown blockquote .mp-block:last-child > :last-child { margin-bottom: 0 !important }
.mp-markdown .mp-alert {
  --mp-alert: var(--dsw-alias-brand-primary);
  margin: 1.1em 0;
  padding: 10px 14px;
  border-left: 3px solid var(--mp-alert);
  border-radius: 4px 8px 8px 4px;
  background: color-mix(in srgb, var(--mp-alert) 7%, transparent);
}
.mp-markdown .mp-alert-tip { --mp-alert: var(--dsw-alias-state-success-primary) }
.mp-markdown .mp-alert-important { --mp-alert: color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, var(--dsw-alias-state-error-primary)) }
.mp-markdown .mp-alert-warning { --mp-alert: var(--dsw-alias-state-warn-primary) }
.mp-markdown .mp-alert-caution { --mp-alert: var(--dsw-alias-state-error-primary) }
.mp-alert-label { margin-bottom: 2px; color: var(--mp-alert); font-size: 11px; font-weight: 650; letter-spacing: .04em; line-height: 1.4 }
.mp-alert-body > :first-child { margin-top: .35em }
.mp-alert-body > :last-child { margin-bottom: 0 }
.mp-markdown code { font-family: var(--mp-mono) }
.mp-markdown :not(pre) > code {
  padding: .14em .38em;
  border-radius: 5px;
  background: var(--mp-code-bg);
  font-size: .88em;
}
.mp-markdown pre {
  margin: 1em 0;
  padding: 14px 16px;
  overflow: auto;
  border: 0.5px solid var(--mp-line);
  border-radius: 10px;
  background: var(--mp-code-bg);
  font-size: 12.5px;
  line-height: 1.6;
  tab-size: 2;
}
.mp-markdown pre code { padding: 0; background: transparent; font-size: inherit; white-space: pre }
.mp-markdown .mp-table-wrap { max-width: 100%; margin: 1em 0; overflow-x: auto }
.mp-markdown table { border-collapse: collapse; width: max-content; max-width: 100%; font-size: 13px; line-height: 1.55 }
.mp-markdown :is(th, td) { padding: 8px 14px; border-bottom: 0.5px solid var(--mp-line); text-align: left; vertical-align: top }
.mp-markdown th { color: var(--dsw-alias-label-secondary); font-size: 12.5px; font-weight: 600 }
.mp-markdown a { color: var(--dsw-alias-link, var(--dsw-alias-brand-primary)); text-decoration: none }
.mp-markdown a:hover { text-decoration: underline }
.mp-markdown hr { height: 1px; margin: 2em 0; border: 0; background: var(--mp-line) }
.mp-markdown img { max-width: 100%; height: auto; border-radius: 8px }
.mp-markdown del { color: var(--dsw-alias-label-secondary) }
.mp-markdown .mp-image-alt,
.mp-markdown .mp-plain-link { color: var(--dsw-alias-label-secondary) }
.mp-markdown .mp-raw-html { white-space: pre-wrap; font-family: var(--mp-mono); font-size: .9em }
.mp-paper mark.mp-comment-mark {
  padding: .04em 0;
  border-radius: 3px;
  cursor: pointer;
  color: inherit;
  background: var(--mp-tint);
  box-shadow: inset 0 -1px color-mix(in srgb, var(--mp-accent) 48%, transparent);
  transition: background-color .15s ease, box-shadow .15s ease;
}
.mp-paper mark.mp-comment-mark:hover { background: var(--mp-mark) }
.mp-paper mark.mp-comment-mark[data-active='true'] {
  background: color-mix(in srgb, var(--mp-accent) 28%, transparent);
  box-shadow: inset 0 -2px var(--mp-accent);
}

/* The rail contributes to row height, so dense annotations never cover the next block. */
.mp-annotated {
  --pin-size: 22px;
  --pin-gap: 4px;
  --pin-step: calc(var(--pin-size) + var(--pin-gap));
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: 8px;
  align-items: start;
}
.mp-annotated > :first-child { min-width: 0; overflow-wrap: anywhere }
.mp-annotated > p { line-height: max(1.75em, var(--pin-step)) }
.mp-annotated > :is(h1, h2, h3, h4, h5, h6) { line-height: max(1.35em, var(--pin-step)) }
.mp-annotated > pre, .mp-source-line.mp-annotated { line-height: max(1.6em, var(--pin-step)) }
.mp-annotated table { line-height: max(1.55em, var(--pin-step)) }
.mp-comment-rail {
  --columns: 1;
  position: relative;
  width: calc(var(--columns) * var(--pin-step) - var(--pin-gap));
  min-height: var(--pin-size);
  column-gap: var(--pin-gap);
  user-select: none;
}
@container mp-viewer (min-width: 290px) {
  .mp-comment-rail:has(> :nth-child(2)) { --columns: 2 }
}
@container mp-viewer (min-width: 440px) {
  .mp-comment-rail:has(> :nth-child(3)) { --columns: 3 }
}
.meteo-plan .mp-comment-pin {
  position: absolute;
  display: grid;
  place-items: center;
  width: var(--pin-size);
  height: var(--pin-size);
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--mp-accent) 28%, var(--mp-line));
  border-radius: 8px 8px 8px 2px;
  background: var(--mp-tint);
  color: var(--mp-accent);
  font: 600 11px/1 var(--mp-mono);
}
.mp-comment-pin::before { content: attr(data-number) }
.meteo-plan .mp-comment-pin:is(:hover, :focus-visible) { background: var(--mp-mark); border-color: currentColor }
.meteo-plan .mp-comment-pin[aria-pressed='true'] {
  background: var(--mp-accent);
  color: var(--dsw-alias-label-primary-foreground);
  box-shadow: 0 0 0 2px var(--mp-mark);
}
.mp-comment-number { color: var(--mp-accent); font: 600 12px/1 var(--mp-mono) }
.mp-block { position: relative }
.mp-block-comment {
  position: absolute;
  top: 4px;
  left: -24px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--mp-line-strong);
  border-radius: 999px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-brand-primary);
  font-size: 15px;
  line-height: 1;
  opacity: 0;
  transition: opacity .15s ease, background .15s ease;
}
.mp-block:hover > .mp-block-comment,
.mp-block:focus-within > .mp-block-comment { opacity: 1 }
.meteo-plan .mp-block-comment:hover { background: var(--mp-tint) }

.mp-comment {
  min-width: 0;
  padding: 10px 12px;
  border: 0.5px solid var(--mp-line);
  border-radius: 10px;
  background: var(--mp-soft);
}
.mp-comment-detail {
  border-color: color-mix(in srgb, var(--mp-accent) 40%, var(--mp-line));
  background: var(--dsw-alias-bg-base);
}
.mp-comment-head { display: flex; align-items: center; gap: 8px; min-width: 0 }
.mp-comment-anchor {
  min-width: 0;
  flex: 1;
  padding: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  text-align: start;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meteo-plan .mp-comment-anchor:enabled:hover { color: var(--dsw-alias-label-primary) }
.mp-comment-remove { flex: none; padding: 2px 4px; border-radius: 4px; color: var(--dsw-alias-label-secondary); font-size: 11px }
.meteo-plan .mp-comment-remove:enabled:hover { color: var(--dsw-alias-label-primary); background: var(--mp-hover) }
.mp-comment-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 16px;
  line-height: 1;
}
.meteo-plan .mp-comment-close:enabled:hover { color: var(--dsw-alias-label-primary); background: var(--mp-hover) }
.mp-comment-input {
  display: block;
  width: 100%;
  min-height: 48px;
  margin-top: 8px;
  padding: 8px 10px;
  resize: vertical;
  border: 0.5px solid var(--mp-line);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  font-size: 13px;
  line-height: 1.5;
}
.mp-comment-input:focus { outline: none; border-color: var(--dsw-alias-brand-primary) }
.mp-comment-input[aria-invalid='true'] { border-color: var(--dsw-alias-state-error-primary) }
.mp-comment p { margin: 6px 0 0; white-space: pre-wrap }
.mp-comment blockquote { margin: 6px 0; padding-left: 10px; border-left: 2px solid var(--mp-line-strong); color: var(--dsw-alias-label-secondary) }

/* Keep the composer, detail and rebind actions in one bounded scroll area. */
.mp-feedback {
  flex: none;
  max-height: 42%;
  overflow: auto;
  overscroll-behavior: contain;
  margin: 0 24px 8px;
  padding: 3px;
}
.mp-comment-composer {
  padding: 10px;
  border: 0.5px solid var(--mp-line-strong);
  border-radius: 12px;
  background: var(--dsw-alias-bg-base);
}
.mp-comment-composer + .mp-comments { margin-top: 6px }
.mp-composer-quote {
  margin-bottom: 8px;
  padding-left: 9px;
  border-left: 2px solid var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mp-composer-box {
  padding: 7px 9px;
  border: 0.5px solid var(--mp-line);
  border-radius: 10px;
  background: var(--mp-soft);
  transition: border-color .15s ease;
}
.mp-composer-box:focus-within { border-color: var(--dsw-alias-brand-primary) }
.mp-composer-box .mp-comment-input { min-height: 46px; margin: 0; padding: 0; resize: vertical; border: 0; background: transparent; outline: none }
.mp-composer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px }
.mp-composer-quote-action { margin-right: auto }
.mp-composer-submit { height: 28px; padding: 0 12px; font-size: 12px }

.meteo-plan .mp-text-button { padding: 4px 6px; border-radius: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5 }
.meteo-plan .mp-text-button:enabled:hover { color: var(--dsw-alias-label-primary); background: var(--mp-hover) }

.mp-toast {
  position: absolute;
  z-index: 16;
  bottom: 16px;
  left: 50%;
  max-width: calc(100% - 32px);
  margin: 0;
  padding: 6px 12px;
  transform: translateX(-50%);
  border: 0.5px solid var(--mp-line-strong);
  border-radius: 999px;
  background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-base));
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: var(--mp-shadow);
}
.mp-comments-toggle {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.5;
}
.mp-comments-toggle::before { content: '▸'; font-size: 10px; transition: transform .15s ease }
.mp-comments-toggle[aria-expanded='true']::before { transform: rotate(90deg) }
.meteo-plan .mp-comments-toggle:hover { color: var(--dsw-alias-label-primary); background: var(--mp-hover) }
.mp-comments-list {
  margin-top: 6px;
  padding: 8px 12px;
  border: 0.5px solid var(--mp-line);
  border-radius: 10px;
  background: var(--mp-soft);
}
.mp-comments-list .mp-comment { background: var(--dsw-alias-bg-base) }
.mp-comments-list .mp-comment + .mp-comment { margin-top: 6px }

/* Overall note, conflict controls, and decision bar */
.mp-note-area { flex: none; padding: 0 24px 10px }
.mp-note {
  display: block;
  width: 100%;
  min-height: 36px;
  max-height: 120px;
  padding: 8px 12px;
  resize: vertical;
  border: 0.5px solid var(--mp-line);
  border-radius: 10px;
  background: var(--mp-soft);
  font-size: 13px;
  line-height: 1.5;
}
.mp-note::placeholder { color: var(--dsw-alias-label-secondary); opacity: .75 }
.mp-note:focus { outline: none; border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-base) }
.mp-draft {
  flex: none;
  margin: 0 24px 10px;
  padding: 10px 12px;
  border: 0.5px solid var(--mp-line-strong);
  border-radius: 10px;
  background: var(--mp-soft);
  font-size: 12px;
}
.mp-draft-actions { display: flex; align-items: center; gap: 6px }
.mp-draft-compare { margin-top: 8px; color: var(--dsw-alias-label-secondary) }
.mp-draft-compare pre { margin: 6px 0; white-space: pre-wrap }

.mp-footer {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 24px;
  border-top: 0.5px solid var(--mp-line);
  background: var(--dsw-alias-bg-base);
}
.mp-footer-status { display: flex; flex: 1; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; min-width: 0 }
.mp-phase {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--mp-soft);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}
.mp-state-note { color: var(--dsw-alias-label-secondary); font-size: 12px }
.mp-footer-actions { display: flex; flex: none; align-items: center; gap: 8px }

.meteo-plan .mp-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 14px;
  border-radius: var(--dsw-radius-md, 8px);
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}
.meteo-plan .mp-button-primary { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); color: var(--dsw-alias-label-primary-foreground, #fff) }
.meteo-plan .mp-button-primary:enabled:hover { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)) }
.meteo-plan .mp-button-ghost { color: var(--dsw-alias-label-secondary) }
.meteo-plan .mp-button-ghost:enabled:hover { color: var(--dsw-alias-label-primary); background: var(--mp-hover) }
.meteo-plan .mp-button-outline { border: 0.5px solid var(--dsw-alias-border-l3, var(--mp-line-strong)) }
.meteo-plan .mp-button-outline:enabled:hover { background: var(--mp-hover) }

/* Source view */
.mp-source { font-family: var(--mp-mono); font-size: 12.5px; line-height: 1.6 }
.mp-source-line {
  position: relative;
  min-height: 1.6em;
  padding: 0 16px 0 4.6em;
  white-space: pre-wrap;
  tab-size: 2;
}
.mp-source-line::before {
  position: absolute;
  top: 0;
  left: 0;
  width: 3.4em;
  padding-right: .8em;
  color: var(--dsw-alias-label-secondary);
  opacity: .55;
  text-align: right;
  content: attr(data-line);
  user-select: none;
}
.mp-source-line:focus { background: var(--mp-tint); outline: none }
@container mp-viewer (max-width: 460px) {
  .mp-toolbar { padding: 10px 14px 4px }
  .mp-paper { padding: 12px 14px 24px 26px }
  .mp-paper.mp-source { padding: 8px 12px 24px }
  .mp-source-line { padding-right: 0 }
  .mp-feedback { margin: 0 12px 6px }
  .mp-comment-head { gap: 4px; flex-wrap: wrap }
  .mp-comment { padding: 8px }
}
@media (prefers-reduced-motion: reduce) {
  .meteo-plan.mp-entry, .meteo-plan .mp-comment-pin, .mp-paper mark.mp-comment-mark { transition: none }
}

@container mp-tab (max-width: 460px) {
  .mp-alerts { margin: 10px 16px 0 }
  .mp-note-area { padding: 0 16px 8px }
  .mp-draft { margin: 0 16px 8px }
  .mp-footer { padding: 10px 16px; flex-wrap: wrap }
  .mp-footer-actions { flex-wrap: wrap; max-width: 100% }
  .mp-footer-status { flex: 1 1 auto }
  .mp-footer .mp-button { height: auto; min-height: 32px; white-space: normal }
  .mp-block-comment { left: -24px; background: var(--dsw-alias-bg-base) }
}

@media (hover: none) {
  .mp-block-comment { opacity: .6 }
}
`
