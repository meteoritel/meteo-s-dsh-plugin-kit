export const styles = `
.meteo-persona {
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  font: inherit;
}
.meteo-persona *,
.meteo-persona *::before,
.meteo-persona *::after {
  box-sizing: border-box;
}
.meteo-persona .mpe-row {
  align-items: center;
  background: transparent;
  border: none;
  border-radius: var(--dsw-radius-sm, 4px);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  display: flex;
  font: inherit;
  font-size: 13px;
  font-weight: 400;
  gap: 8px;
  justify-content: space-between;
  line-height: 20px;
  min-height: 32px;
  padding: 6px 12px;
  text-align: left;
  width: 100%;
}
.meteo-persona .mpe-row:disabled {
  cursor: default;
  opacity: 0.55;
}
.meteo-persona .mpe-row-menu {
  padding: 6px 10px 6px 8px;
}
.meteo-persona .mpe-row-pane {
  padding: 6px 8px;
}
.meteo-persona .mpe-row-radio {
  align-items: flex-start;
  justify-content: flex-start;
  min-height: 0;
  padding: 6px 8px;
}
.meteo-persona .mpe-muted {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 16px;
}
.meteo-persona .mpe-warn {
  color: var(--dsw-alias-state-warn-primary);
  font-size: 12px;
  line-height: 16px;
}
.meteo-persona .mpe-pane {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px 0;
  width: 100%;
}
.meteo-persona .mpe-switch {
  align-items: center;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 24%, var(--dsw-alias-bg-base));
  border: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 36%, transparent);
  border-radius: 999px;
  display: flex;
  flex-shrink: 0;
  height: 20px;
  padding: 2px;
  width: 36px;
}
.meteo-persona .mpe-switch.is-on {
  background: var(--dsw-alias-brand-primary);
  border-color: var(--dsw-alias-brand-primary);
}
.meteo-persona .mpe-switch-knob {
  background: var(--dsw-alias-bg-base);
  border-radius: 50%;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
  display: block;
  height: 14px;
  transform: translateX(0);
  transition: transform 120ms ease;
  width: 14px;
}
.meteo-persona .mpe-switch.is-on .mpe-switch-knob {
  transform: translateX(16px);
}
.meteo-persona .mpe-radio {
  align-items: center;
  border: 1.5px solid var(--dsw-alias-label-secondary);
  border-radius: 50%;
  display: flex;
  flex-shrink: 0;
  height: 14px;
  justify-content: center;
  margin-top: 3px;
  width: 14px;
}
.meteo-persona .mpe-radio.is-selected {
  border-color: var(--dsw-alias-brand-primary);
}
.meteo-persona .mpe-radio-dot {
  background: var(--dsw-alias-brand-primary);
  border-radius: 50%;
  height: 6px;
  width: 6px;
}
.meteo-persona .mpe-input {
  background: var(--dsw-alias-bg-base);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 28%, transparent);
  border-radius: var(--dsw-radius-sm, 6px);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  padding: 8px 10px;
  width: 100%;
}
.meteo-persona .mpe-input:disabled {
  opacity: 0.55;
}
.meteo-persona .mpe-input.is-readonly {
  opacity: 0.72;
}
.meteo-persona .mpe-textarea {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  height: 36vh;
  line-height: 21px;
  min-height: 240px;
  resize: vertical;
}
.meteo-persona .mpe-btn {
  align-items: center;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 28%, transparent);
  border-radius: var(--dsw-radius-sm, 4px);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  display: inline-flex;
  font: inherit;
  font-size: 13px;
  justify-content: center;
  line-height: 18px;
  min-height: 32px;
  padding: 5px 12px;
}
.meteo-persona .mpe-btn:disabled {
  cursor: default;
  opacity: 0.55;
}
.meteo-persona .mpe-btn-sm {
  font-size: 12px;
  min-height: 28px;
  padding: 4px 9px;
}
.meteo-persona .mpe-btn-primary {
  background: var(--dsw-alias-brand-primary);
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base);
  font-weight: 500;
  min-width: 72px;
}
.meteo-persona .mpe-btn-warn {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, transparent);
  color: var(--dsw-alias-state-warn-primary);
}
.meteo-persona .mpe-btn-warn-solid {
  background: var(--dsw-alias-state-warn-primary);
  border-color: var(--dsw-alias-state-warn-primary);
  color: var(--dsw-alias-bg-base);
  font-weight: 500;
}
.meteo-persona .mpe-backdrop {
  align-items: center;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 30%, transparent);
  display: flex;
  inset: 0;
  justify-content: center;
  padding: 16px;
  pointer-events: auto;
  position: fixed;
}
.meteo-persona .mpe-dialog {
  background: var(--dsw-alias-bg-base);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent);
  border-radius: var(--dsw-radius-lg, 12px);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.24);
  color: var(--dsw-alias-label-primary);
  display: flex;
  flex-direction: column;
  height: min(760px, calc(100vh - 32px));
  max-width: 100%;
  outline: none;
  overflow: hidden;
  position: relative;
  width: min(720px, calc(100vw - 32px));
}
.meteo-persona .mpe-header {
  align-items: center;
  background: var(--dsw-alias-bg-base);
  border-bottom: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent);
  display: flex;
  flex-shrink: 0;
  gap: 12px;
  justify-content: space-between;
  padding: 14px 20px;
}
.meteo-persona .mpe-selector-bar {
  background: var(--dsw-alias-bg-base);
  border-bottom: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent);
  display: flex;
  flex-shrink: 0;
  padding: 12px 20px;
}
.meteo-persona .mpe-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  overflow-y: auto;
  padding: 20px;
  width: 100%;
}
.meteo-persona .mpe-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.meteo-persona .mpe-footer {
  background: var(--dsw-alias-bg-base);
  border-top: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  gap: 10px;
  padding: 12px 20px 16px;
}
.meteo-persona .mpe-confirm-backdrop {
  align-items: center;
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 88%, transparent);
  display: flex;
  inset: 0;
  justify-content: center;
  padding: 20px;
  position: absolute;
}
.meteo-persona .mpe-confirm-dialog {
  background: var(--dsw-alias-bg-base);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 20%, transparent);
  border-radius: var(--dsw-radius-lg, 12px);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.2);
  max-width: 400px;
  padding: 18px;
  width: 100%;
}
`
