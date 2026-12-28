export const styles = `
.meteo-plan {
  --mp-line: color-mix(in srgb, var(--dsw-alias-label-secondary) 18%, transparent);
  --mp-line-strong: color-mix(in srgb, var(--dsw-alias-label-secondary) 34%, transparent);
  --mp-tint: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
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

.mp-notice {
  margin: 0 0 8px;
  padding: 8px 10px;
  border: 1px solid var(--mp-line);
  border-radius: 8px;
  color: var(--dsw-alias-label-secondary);
  background: var(--mp-tint);
}

.mp-review-card {
  overflow: hidden;
  border: 1px solid var(--mp-line-strong);
  border-radius: 12px;
  background: var(--dsw-alias-bg-base);
}

.mp-card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px 11px;
  border-bottom: 1px solid var(--mp-line);
}

.mp-card-heading { min-width: 0 }
.mp-kicker {
  display: block;
  margin-bottom: 3px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  letter-spacing: .04em;
  text-transform: uppercase;
}
.mp-card-title {
  overflow: hidden;
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mp-comment-count {
  display: inline-flex;
  margin-top: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  color: var(--dsw-alias-brand-primary);
  background: var(--mp-tint);
  font-size: 11px;
}
.mp-collapse {
  flex: 0 0 auto;
  padding: 4px 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}

.mp-status-line {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--mp-line);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}
.mp-status-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--dsw-alias-brand-primary);
}
.mp-status-divider { opacity: .55 }
.mp-card-content { padding: 0 16px 14px }

.mp-previous-select {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 0 2px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.mp-previous-select select {
  min-width: 0;
  flex: 1;
  border: 1px solid var(--mp-line);
  border-radius: 7px;
  padding: 6px 8px;
  background: var(--dsw-alias-bg-base);
}
.mp-document { min-width: 0; padding-top: 10px }

.mp-viewer { min-width: 0 }
.mp-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 0 0 8px;
}
.mp-view-switch { display: flex; gap: 2px; padding: 2px; border: 1px solid var(--mp-line); border-radius: 8px }
.mp-tool-button { padding: 4px 9px; color: var(--dsw-alias-label-secondary) }
.mp-line-picker { position: relative }
.mp-line-picker summary { padding: 5px 8px; border-radius: 7px; color: var(--dsw-alias-label-secondary); cursor: pointer; list-style: none }
.mp-line-picker summary::-webkit-details-marker { display: none }
.mp-line-picker[open] summary { background: var(--mp-tint) }
.mp-line-controls {
  position: absolute;
  z-index: 2;
  top: 31px;
  left: 0;
  display: flex;
  align-items: end;
  gap: 6px;
  min-width: 220px;
  padding: 9px;
  border: 1px solid var(--mp-line-strong);
  border-radius: 9px;
  background: var(--dsw-alias-bg-base);
  box-shadow: 0 8px 24px color-mix(in srgb, var(--dsw-alias-label-primary) 12%, transparent);
}
.mp-line-controls label { display: grid; gap: 3px; color: var(--dsw-alias-label-secondary); font-size: 11px }
.mp-line-controls input { width: 5.2em; border: 1px solid var(--mp-line); border-radius: 6px; padding: 4px 6px; background: var(--dsw-alias-bg-base) }
.mp-toolbar-hint { overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 11px; text-overflow: ellipsis; white-space: nowrap }

.mp-paper {
  max-height: 44dvh;
  overflow: auto;
  padding: 6px 8px;
  border: 1px solid var(--mp-line);
  border-radius: 10px;
  background: var(--dsw-alias-bg-base);
  overscroll-behavior: contain;
  scroll-padding-block: 8px 5rem;
  user-select: text;
}
.mp-paper :is(h1, h2, h3, h4, h5, h6) { margin: 0; font-weight: 650; line-height: 1.35 }
.mp-paper h1 { font-size: 1.35em }
.mp-paper h2 { font-size: 1.2em }
.mp-paper h3 { font-size: 1.1em }
.mp-paper :is(ol, ul) { padding-inline-start: 1.5em; list-style: revert }
.mp-paper :is(p, blockquote) { margin: 0; white-space: pre-wrap }
.mp-paper blockquote { padding-inline-start: 12px; border-inline-start: 2px solid var(--mp-line-strong); color: var(--dsw-alias-label-secondary) }
.mp-paper [data-line] { white-space: pre-wrap; min-height: 1.55em; font-family: monospace; padding-inline-start: 4.5em }
.mp-paper [data-line]::before {
  display: inline-block;
  width: 4em;
  margin-inline-start: -4.5em;
  color: var(--dsw-alias-label-secondary);
  content: attr(data-line);
  user-select: none;
}
.mp-paper :is(pre, table) { display: block; max-width: 100%; max-height: 25dvh; overflow: auto }
.mp-paper pre { margin: 0; white-space: pre }
.mp-paper td { min-width: 6em; padding: 4px 8px; border: 1px solid var(--mp-line) }

.mp-block { position: relative; margin: 0; padding: 9px 30px 9px 4px; border-bottom: 1px solid color-mix(in srgb, var(--mp-line) 70%, transparent) }
.mp-block:last-child { border-bottom: 0 }
.mp-block:hover, .mp-block:focus-within { background: color-mix(in srgb, var(--mp-tint) 45%, transparent) }
.mp-block-main { position: relative }
.mp-block-comment {
  position: absolute;
  top: 0;
  right: -2px;
  padding: 3px 6px;
  border: 1px solid var(--mp-line);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  opacity: 0;
}
.mp-block:hover .mp-block-comment, .mp-block:focus-within .mp-block-comment { opacity: 1 }
.mp-inline-comments { display: grid; gap: 7px; margin-top: 8px; padding-inline-start: 10px; border-inline-start: 2px solid var(--dsw-alias-brand-primary) }

.mp-comment {
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--mp-line);
  border-radius: 9px;
  background: var(--mp-tint);
}
.mp-comment-head { display: flex; align-items: center; gap: 8px; min-width: 0 }
.mp-comment-anchor { min-width: 0; flex: 1; padding: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; text-align: start; text-overflow: ellipsis; white-space: nowrap }
.mp-comment-remove { flex: 0 0 auto; padding: 2px 4px; color: var(--dsw-alias-label-secondary); font-size: 11px }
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
.mp-selection { margin-top: 9px; padding: 9px 10px; border: 1px solid var(--mp-line-strong); border-radius: 9px; background: var(--mp-tint) }
.mp-selection pre { margin: 6px 0; white-space: pre-wrap }
.mp-selection-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center }
.mp-unassigned-comments { display: grid; gap: 8px; margin-top: 9px }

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
.mp-inline-notice, .mp-error, .mp-privacy { margin: 8px 0 0; font-size: 11px }
.mp-privacy { color: var(--dsw-alias-label-secondary) }
.mp-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 10px 16px;
  border-top: 1px solid var(--mp-line);
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 92%, var(--dsw-alias-label-secondary) 8%);
}
.mp-button { min-height: 30px; padding: 6px 10px; font-size: 12px }
.mp-button-quiet { color: var(--dsw-alias-label-secondary) }
.mp-button-secondary { border: 1px solid var(--mp-line-strong) !important }
.mp-button-primary { margin-inline-start: auto; border: 1px solid var(--dsw-alias-brand-primary) !important; color: var(--dsw-alias-brand-primary) }
.mp-delivery-status { margin: 0; padding: 0 16px 10px; color: var(--dsw-alias-label-secondary); font-size: 11px }

.mp-history {
  margin-top: 9px;
  border: 1px solid var(--mp-line);
  border-radius: 10px;
  background: var(--dsw-alias-bg-base);
}
.mp-history summary { padding: 10px 12px; color: var(--dsw-alias-label-secondary); cursor: pointer; list-style: none }
.mp-history summary::-webkit-details-marker { display: none }
.mp-history summary::before { margin-inline-end: 6px; content: '›'; transition: transform .15s ease; display: inline-block }
.mp-history[open] summary::before { transform: rotate(90deg) }
.mp-history-mode { display: block; padding: 0 12px 8px }
.mp-history-entry { margin: 0 8px 8px; padding: 8px; border: 1px solid var(--mp-line); border-radius: 8px }
.mp-history-toggle { width: 100%; padding: 0; color: var(--dsw-alias-label-primary); text-align: start }
.mp-history-note { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 11px }
.mp-history-draft { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--mp-line); font-size: 12px }
.mp-history-draft p { margin: 5px 0; white-space: pre-wrap }

@media (max-width: 520px) {
  .mp-card-header, .mp-card-content, .mp-actions { padding-inline: 12px }
  .mp-toolbar-hint { display: none }
  .mp-actions { flex-wrap: wrap }
  .mp-button-primary { margin-inline-start: 0 }
}

@media (hover: none) {
  .mp-block-comment { opacity: 1 }
}
`
