export const styles = `
.meteo-plan {
  --mp-line: color-mix(in srgb, var(--dsw-alias-label-secondary) 18%, transparent);
  --mp-line-strong: color-mix(in srgb, var(--dsw-alias-label-secondary) 34%, transparent);
  --mp-tint: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
  --mp-surface: color-mix(in srgb, var(--dsw-alias-bg-base) 94%, var(--dsw-alias-label-secondary) 6%);
  --mp-code-bg: color-mix(in srgb, var(--dsw-alias-bg-base) 91%, var(--dsw-alias-label-secondary) 9%);
  --mp-mark: color-mix(in srgb, var(--dsw-alias-brand-primary) 20%, transparent);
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
  border-radius: 7px;
  background: transparent;
  cursor: pointer;
  overflow-wrap: anywhere;
  transition: background .15s ease, color .15s ease, border-color .15s ease, opacity .15s ease;
}

.meteo-plan button:disabled { opacity: .5; cursor: default }
.meteo-plan button:enabled:hover { background: var(--mp-tint) }
.meteo-plan :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px }
.meteo-plan small { color: var(--dsw-alias-label-secondary) }
.meteo-plan [role='alert'] { color: var(--dsw-alias-state-warn-primary) }

.meteo-plan .mp-bubble {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 26%, transparent);
  border-radius: 999px;
  color: var(--dsw-alias-brand-primary);
  background: var(--mp-tint);
  font-size: 12px;
  line-height: 1.45;
  white-space: nowrap;
}

.mp-review-card {
  overflow: hidden;
  border: 1px solid var(--mp-line-strong);
  border-radius: 12px;
  background: var(--dsw-alias-bg-base);
}

.mp-card-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--mp-line);
}

.mp-md, .mp-phase { padding: 3px 6px; color: var(--dsw-alias-brand-primary); background: var(--mp-tint); font-size: 12px; border-radius: 5px }
.mp-md { margin-inline-end: 8px; font-family: var(--mp-mono) }
.mp-path { min-width: 0; max-width: 100%; user-select: text }
.meteo-plan summary { cursor: pointer }
.meteo-plan .mp-card-title {
  min-width: 0;
  flex: 1 1 120px;
  text-align: start;
  padding: 4px;
  overflow: hidden;
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mp-status-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  padding: 5px 12px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}
.mp-tab {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: 12px;
  gap: 8px;
}
.mp-tab > :not(.mp-viewer) { flex: none }
.mp-tab > .mp-card-header { padding: 0 0 8px }
.mp-tab details pre { white-space: pre-wrap }
.mp-comments { max-height: 33%; overflow: auto; flex: none; margin-top: 8px }
.mp-comments .mp-comment { margin-top: 6px }

/* Reader */
.mp-viewer { display: flex; flex-direction: column; position: relative; flex: 1 0 250px; min-width: 0; min-height: 0 }
.mp-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 0 0 10px;
}
.mp-view-switch {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--mp-line);
  border-radius: 8px;
  background: var(--mp-surface);
}
.mp-tool-button { padding: 4px 10px; border-radius: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.4 }
.meteo-plan .mp-tool-button.mp-active {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  font-weight: 600;
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent);
}
.mp-line-picker { position: relative }
.mp-line-picker summary {
  padding: 5px 9px;
  border: 1px solid var(--mp-line);
  border-radius: 7px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  cursor: pointer;
  list-style: none;
}
.mp-line-picker summary::-webkit-details-marker { display: none }
.mp-line-picker[open] summary { background: var(--mp-tint) }
.mp-line-controls {
  position: absolute;
  z-index: 2;
  top: 34px;
  left: 0;
  display: flex;
  align-items: end;
  gap: 6px;
  min-width: 230px;
  padding: 10px;
  border: 1px solid var(--mp-line-strong);
  border-radius: 9px;
  background: var(--dsw-alias-bg-base);
  box-shadow: 0 8px 24px color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent);
}
.mp-line-controls label { display: grid; gap: 3px; color: var(--dsw-alias-label-secondary); font-size: 11px }
.mp-line-controls input {
  width: 5.2em;
  border: 1px solid var(--mp-line);
  border-radius: 6px;
  padding: 4px 6px;
  background: var(--dsw-alias-bg-base);
}
.mp-toolbar-hint { overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 11px; text-overflow: ellipsis; white-space: nowrap }

.mp-paper {
  flex: 1 1 auto;
  min-height: 110px;
  overflow: auto;
  padding: 18px 22px;
  border: 1px solid var(--mp-line);
  border-radius: 10px;
  background: var(--dsw-alias-bg-base);
  overscroll-behavior: contain;
  scroll-padding-block: 12px 5rem;
  user-select: text;
}
.mp-paper.mp-source { padding: 12px 0 }

/* GitHub-flavored Markdown typography */
.mp-markdown { font-size: 14px; line-height: 1.65 }
.mp-markdown > :first-child,
.mp-markdown > .mp-block:first-child > :first-child { margin-top: 0 !important }
.mp-markdown > :last-child,
.mp-markdown > .mp-block:last-child > :last-child { margin-bottom: 0 !important }
.mp-markdown :is(h1, h2, h3, h4, h5, h6) {
  margin: 1.5em 0 .65em;
  color: var(--dsw-alias-label-primary);
  font-weight: 650;
  line-height: 1.3;
}
.mp-markdown h1 { padding-bottom: .3em; border-bottom: 1px solid var(--mp-line); font-size: 1.75em }
.mp-markdown h2 { padding-bottom: .25em; border-bottom: 1px solid var(--mp-line); font-size: 1.4em }
.mp-markdown h3 { font-size: 1.18em }
.mp-markdown h4 { font-size: 1em }
.mp-markdown h5 { font-size: .92em; color: var(--dsw-alias-label-secondary) }
.mp-markdown h6 { font-size: .88em; color: var(--dsw-alias-label-secondary) }
.mp-markdown p { margin: .9em 0 }
.mp-markdown :is(ul, ol) { margin: .9em 0; padding-left: 1.7em }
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
  margin: .9em 0;
  padding: 0 1em;
  border-left: 3px solid var(--mp-line-strong);
  color: var(--dsw-alias-label-secondary);
}
.mp-markdown blockquote .mp-block > p { margin: .55em 0 }
.mp-markdown blockquote .mp-block:first-child > :first-child { margin-top: 0 !important }
.mp-markdown blockquote .mp-block:last-child > :last-child { margin-bottom: 0 !important }
.mp-markdown code { font-family: var(--mp-mono) }
.mp-markdown :not(pre) > code {
  padding: .15em .38em;
  border: 1px solid var(--mp-line);
  border-radius: 5px;
  background: var(--mp-code-bg);
  font-size: .88em;
}
.mp-markdown pre {
  margin: .9em 0;
  padding: 12px 14px;
  overflow: auto;
  border: 1px solid var(--mp-line);
  border-radius: 8px;
  background: var(--mp-code-bg);
  font-size: 12.5px;
  line-height: 1.55;
  tab-size: 2;
}
.mp-markdown pre code { padding: 0; border: 0; background: transparent; font-size: inherit; white-space: pre }
.mp-markdown .mp-table-wrap { max-width: 100%; margin: .9em 0; overflow-x: auto }
.mp-markdown table { border-collapse: collapse; width: max-content; max-width: 100%; font-size: 13px; line-height: 1.5 }
.mp-markdown :is(th, td) { padding: 7px 12px; border: 1px solid var(--mp-line); text-align: left; vertical-align: top }
.mp-markdown th { background: var(--mp-surface); font-weight: 600 }
.mp-markdown tbody tr:nth-child(2n) td { background: color-mix(in srgb, var(--mp-surface) 60%, transparent) }
.mp-markdown a { color: var(--dsw-alias-link, var(--dsw-alias-brand-primary)); text-decoration: none }
.mp-markdown a:hover { text-decoration: underline }
.mp-markdown hr { height: 1px; margin: 1.5em 0; border: 0; background: var(--mp-line-strong) }
.mp-markdown img { max-width: 100%; height: auto; border-radius: 6px }
.mp-markdown del { color: var(--dsw-alias-label-secondary) }
.mp-markdown .mp-image-alt,
.mp-markdown .mp-plain-link { color: var(--dsw-alias-label-secondary) }
.mp-markdown .mp-raw-html { white-space: pre-wrap; font-family: var(--mp-mono); font-size: .9em }
.mp-markdown mark {
  padding: .05em 0;
  border-radius: 3px;
  color: inherit;
  background: var(--mp-mark);
  box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent);
}
.mp-markdown mark.mp-comment-mark { cursor: pointer; transition: background .15s ease }
.mp-markdown mark.mp-comment-mark:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, transparent) }

/* Block wrappers stay layout-neutral; only the source view shows line numbers. */
.mp-block { position: relative }
.mp-block-comment {
  position: absolute;
  top: 4px;
  right: 2px;
  padding: 2px 7px !important;
  border: 1px solid var(--mp-line) !important;
  border-radius: 6px !important;
  background: var(--dsw-alias-bg-base) !important;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  opacity: 0;
  transition: opacity .15s ease;
}
.mp-block:hover > .mp-block-comment,
.mp-block:focus-within > .mp-block-comment { opacity: 1 }
.mp-comment-float {
  position: absolute;
  z-index: 6;
  top: 4px;
  right: 4px;
  width: min(320px, calc(100% - 8px));
  pointer-events: none;
}
.mp-comment {
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--mp-line);
  border-radius: 8px;
  background: var(--mp-surface);
}
.mp-comment-bubble {
  pointer-events: auto;
  padding: 10px 12px;
  border: 1px solid var(--mp-line-strong);
  border-radius: 14px 14px 4px 14px;
  background: var(--dsw-alias-bg-base);
  box-shadow: 0 12px 32px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent),
    0 2px 8px color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent);
}
.mp-comment-head { display: flex; align-items: center; gap: 8px; min-width: 0 }
.mp-comment-anchor {
  min-width: 0;
  flex: 1;
  padding: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  text-align: start;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mp-comment-remove { flex: 0 0 auto; padding: 2px 4px; color: var(--dsw-alias-label-secondary); font-size: 11px }
.mp-comment-close {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  padding: 0 !important;
  color: var(--dsw-alias-label-secondary);
  font-size: 15px;
  line-height: 1;
}
.mp-comment-input {
  display: block;
  width: 100%;
  min-height: 48px;
  margin-top: 7px;
  resize: vertical;
  border: 1px solid var(--mp-line);
  border-radius: 7px;
  padding: 7px 8px;
  background: var(--dsw-alias-bg-base);
}
.mp-comment-input[aria-invalid='true'] { border-color: var(--dsw-alias-state-warn-primary) }
.mp-comment p { margin: 6px 0 0; white-space: pre-wrap }
.mp-comment blockquote { margin: 6px 0; padding-left: 10px; border-left: 2px solid var(--mp-line-strong); color: var(--dsw-alias-label-secondary) }

/* Selection and feedback controls */
.mp-selection {
  max-height: 35%;
  overflow: auto;
  margin-top: 10px;
  padding: 9px 11px;
  border: 1px solid var(--mp-line-strong);
  border-radius: 9px;
  background: var(--mp-surface);
}
.mp-selection pre { margin: 6px 0; padding: 8px 10px; border-radius: 6px; background: var(--mp-code-bg); white-space: pre-wrap }
.mp-selection-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center }
.mp-selection-actions button { padding: 4px 9px; border: 1px solid var(--mp-line); font-size: 12px }

.mp-feedback { display: grid; gap: 6px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--mp-line) }
.mp-feedback-label { color: var(--dsw-alias-label-secondary); font-size: 12px }
.mp-feedback textarea {
  width: 100%;
  resize: vertical;
  border: 1px solid var(--mp-line);
  border-radius: 8px;
  padding: 8px 9px;
  background: var(--dsw-alias-bg-base);
}
.mp-button { min-height: 30px; padding: 6px 10px; font-size: 12px }
.mp-button-secondary { border: 1px solid var(--mp-line-strong) !important }
.meteo-plan .mp-button-primary { border: 1px solid var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); background: var(--mp-tint) }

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
  opacity: .6;
  text-align: right;
  content: attr(data-line);
  user-select: none;
}
.mp-source-line:focus { background: var(--mp-tint); outline: none }
.mp-source mark { color: inherit; background: var(--mp-mark); border-radius: 2px }

@media (max-width: 520px) {
  .mp-paper { padding: 14px 16px }
  .mp-toolbar-hint { display: none }
}

@media (hover: none) {
  .mp-block-comment { opacity: 1 }
}
`
