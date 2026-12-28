export const styles = `
.meteo-plan {
  --mp-edge: color-mix(in srgb,var(--dsw-alias-label-secondary) 32%,transparent);
  --mp-tint: color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);
  box-sizing:border-box; width:100%; max-height:70dvh; overflow:auto; overscroll-behavior:contain;
  padding:12px 16px; border:1px solid var(--mp-edge); border-radius:14px;
  background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-size:14px;
  line-height:1.55; overflow-wrap:anywhere; scroll-padding-block:8px 5rem;
}
.meteo-plan :is(button,input,textarea,select) {
  box-sizing:border-box; font:inherit; color:inherit; border:1px solid var(--mp-edge);
  background:var(--dsw-alias-bg-base); max-width:100%; border-radius:8px; padding:4px 10px;
}
.meteo-plan button { cursor:pointer; text-align:start; white-space:normal; overflow-wrap:anywhere }
.meteo-plan button:disabled { opacity:.55; cursor:default }
.meteo-plan :is(button:enabled:hover,mark,.mp-selection) { background:var(--mp-tint); color:inherit }
.meteo-plan :focus-visible { outline:2px solid var(--dsw-alias-brand-primary); outline-offset:1px }
.meteo-plan small { color:var(--dsw-alias-label-secondary); display:block; margin:5px 0 }
.meteo-plan summary { cursor:pointer; padding:4px 0 }
.meteo-plan textarea { width:100%; display:block; resize:vertical; margin:6px 0 }
.meteo-plan textarea[aria-invalid=true] { border-color:var(--dsw-alias-state-warn-primary) }
.meteo-plan [role=alert] { color:var(--dsw-alias-state-warn-primary) }
.meteo-plan input { width:6em }
.meteo-plan .mp-row { display:flex; gap:6px; flex-wrap:wrap; align-items:center; margin:6px 0 }
.meteo-plan .mp-row strong { flex:1 1 12em }
.meteo-plan .mp-actions { position:sticky; bottom:0; background:var(--dsw-alias-bg-base); padding:6px 0 }
.meteo-plan .mp-actions button:last-child:not(:only-child) { margin-inline-start:auto; border-color:var(--dsw-alias-brand-primary) }
.meteo-plan .mp-paper { max-height:35dvh; overflow:auto; padding:0 10px; user-select:text; border-inline-start:2px solid var(--mp-edge) }
.meteo-plan .mp-paper :is(h1,h2,h3,h4,h5,h6) { font-weight:600; font-size:1.08em; margin:10px 0 5px }
.meteo-plan .mp-paper h1 { font-size:1.25em }
.meteo-plan .mp-paper :is(ol,ul) { padding-inline-start:1.5em; list-style:revert }
.meteo-plan .mp-paper [data-line] { white-space:pre-wrap; min-height:1.55em; font-family:monospace; padding-inline-start:4.5em }
.meteo-plan [data-line]::before { content:attr(data-line); display:inline-block; margin-inline-start:-4.5em;
  width:4em; color:var(--dsw-alias-label-secondary); user-select:none }
.meteo-plan :is(pre,table) { display:block; overflow:auto; max-width:100%; max-height:25dvh }
.meteo-plan pre { white-space:pre }
.meteo-plan td { border:1px solid var(--mp-edge); padding:4px 8px; min-width:6em }
.meteo-plan .mp-selection,.meteo-plan .mp-comment { padding:8px; margin-top:8px; border:1px solid var(--mp-edge); border-radius:10px }
.meteo-plan :is(p,blockquote) { margin:6px 0; white-space:pre-wrap }
.meteo-plan .mp-selection pre { white-space:pre-wrap }
`
