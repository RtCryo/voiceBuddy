// Colors, radii, and fonts come from the product's design tokens (homebuddy-ui-family).
export default `
  /* The host takes room at the end of the page, so the button never hides the last row. A product
     may set size and placement with the properties (homebuddy-voice); nothing is declared here, so
     a value on the element or any ancestor applies. */
  :host { display: block; height: var(--homebuddy-voice-space, 88px); font-family: var(--font-sans, system-ui, sans-serif); }
  :host([hidden]) { display: none; }
  .dock { position: fixed; z-index: 9; right: calc(var(--homebuddy-voice-right, 16px) + env(safe-area-inset-right));
    bottom: calc(var(--homebuddy-voice-bottom, 16px) + env(safe-area-inset-bottom));
    display: flex; flex-direction: var(--homebuddy-voice-direction, row); align-items: center; gap: 20px;
    transform: translateX(var(--homebuddy-voice-shift, 0)); }
  button { font: inherit; cursor: pointer; }
  button:focus-visible, a:focus-visible, .body:focus-visible { outline: 3px solid var(--color-focus, var(--color-primary, #4f46b8)); outline-offset: 2px; }
  .control { position: relative; isolation: isolate; flex: none; width: var(--homebuddy-voice-size, 56px); height: var(--homebuddy-voice-size, 56px); }
  .talk { display: grid; place-items: center; width: 100%; height: 100%; padding: 0; border: 0; border-radius: 50%; color: var(--homebuddy-voice-color, #fff);
    background: var(--homebuddy-voice-background, var(--color-primary, #4f46b8)); box-shadow: 0 8px 24px rgb(0 0 0 / 24%); }
  .talk[data-state="listening"], .talk[data-state="speaking"], .talk[data-state="working"], .talk[data-state="connecting"] {
    background: var(--homebuddy-voice-background, var(--color-primary-dark, #3d3594)); box-shadow: 0 0 0 6px rgb(127 127 127 / 30%); }
  .talk svg { width: 42%; height: 42%; }
  .wave, .ring { position: absolute; z-index: -1; pointer-events: none; color: var(--homebuddy-voice-ring, var(--color-primary, #4f46b8)); }
  .wave { inset: 0; border-radius: 50%; background: currentColor; opacity: 0; }
  .ring { inset: -20px; width: calc(100% + 40px); height: calc(100% + 40px); }
  @media (prefers-reduced-motion: no-preference) {
    .talk[data-state="listening"], .talk[data-state="speaking"] { box-shadow: none; }
    .talk[data-state="listening"] ~ .wave { animation: wave 2.2s ease-out infinite; }
    .talk[data-state="listening"] ~ .wave + .wave { animation-delay: 1.1s; }
  }
  @keyframes wave { from { transform: scale(1); opacity: .4; } to { transform: scale(1.5); opacity: 0; } }
  /* The last term keeps the line inside the viewport: button, gap, margin, its own padding, and the distance. */
  .status { max-width: var(--homebuddy-voice-status-width, min(60vw, 320px, 100vw - var(--homebuddy-voice-size, 56px) - 20px - 16px - 28px - var(--homebuddy-voice-right, 16px) - env(safe-area-inset-right))); margin: 0; padding: 8px 14px; border-radius: var(--radius-control, 9px);
    background: var(--color-surface, #fff); color: var(--color-text, #344054); font-size: 13px; box-shadow: 0 4px 16px rgb(0 0 0 / 14%); }
  .status a { color: var(--color-primary, #4f46b8); font-weight: 600; }
  dialog { box-sizing: border-box; width: min(100% - 32px, 480px); max-height: 85vh; border: 0; border-radius: var(--radius-card, 14px); padding: 24px;
    background: var(--color-surface, #fff); color: var(--color-text, #344054); box-shadow: 0 20px 80px rgb(0 0 0 / 30%); }
  /* Long details scroll, so that the title and the buttons stay in view. */
  .confirm[open] { display: flex; flex-direction: column; max-height: min(85vh, calc(100% - 32px)); }
  .body { flex: 0 1 auto; min-height: 3em; overflow: auto; overflow-wrap: anywhere; }
  .countdown { flex: none; margin: 16px 0 0; color: var(--color-text-muted, #59677a); font-variant-numeric: tabular-nums; }
  .countdown[hidden] { display: none; }
  .hidden-text { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .confirm h2, .confirm .actions { flex: none; }
  dl { margin: 8px 0 0; }
  dt { font-size: 12px; color: var(--color-text-muted, #59677a); }
  dd { margin: 0 0 8px; white-space: pre-wrap; color: var(--color-text-strong, #1e2a4a); }
  dialog::backdrop { background: rgb(30 42 74 / 55%); }
  h2 { margin: 0 0 16px; font-size: 17px; color: var(--color-text-strong, #1e2a4a); }
  p { font-size: 14px; line-height: 1.5; }
  ul { margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.5; }
  li small { display: block; color: var(--color-text-muted, #59677a); }
  .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; margin-top: 24px; }
  /* The variants below need the class of the row too, or the transparent border here outranks theirs. */
  .actions button { min-height: 46px; padding: 8px 18px; border-radius: var(--radius-control, 9px); border: 1px solid transparent; font-weight: 600; }
  .primary { background: var(--color-primary, #4f46b8); color: #fff; }
  .actions .secondary { background: var(--color-surface, #fff); border-color: var(--color-control-border, #718096); color: var(--color-text-strong, #1e2a4a); }
  .actions .danger { background: var(--color-danger-bg, #fdecec); border-color: var(--color-danger, #a53030); color: var(--color-danger, #a53030); }
`
