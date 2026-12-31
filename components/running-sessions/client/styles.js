export const styles = `
.meteo-running {
  min-width: 0;
  margin-block-start: 8px;
  color: var(--dsw-alias-label-primary);
}
.meteo-running-title {
  padding: 6px var(--dsh-sidebar-row-padding);
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.meteo-running > button {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: var(--dsh-sidebar-label-gap);
  width: 100%;
  min-height: 32px;
  padding: 0 calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset));
  border: var(--dsh-sidebar-paint-inset) solid transparent;
  border-radius: var(--dsw-radius-md);
  background: transparent padding-box;
  color: inherit;
  font: inherit;
  font-size: 14px;
  text-align: start;
  cursor: pointer;
}
.meteo-running > button::before {
  content: "";
  flex: none;
  width: 6px;
  height: 6px;
  margin-inline: 5px;
  border-radius: 50%;
  background-color: var(--dsw-alias-state-business-primary);
}
.meteo-running > button[data-state="unread"]::before {
  background-color: var(--dsw-alias-state-success-primary);
}
.meteo-running > button > span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
@media (hover: hover) {
  .meteo-running > button:hover {
    background-color: var(--dsw-alias-interactive-bg-hover);
  }
}
.meteo-running > button[aria-current] {
  background-color: var(--dsw-alias-interactive-bg-active);
}
.meteo-running > button:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -3px;
}
`
