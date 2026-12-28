# Connect a product

voiceBuddy needs no code for a new product. The product does the following; the binding rules are in
the root capability `homebuddy-voice`.

## 1. MCP endpoint

Serve stateless Streamable HTTP at `/mcp` in the product API, behind its normal token check.

- Tool names are `lower_snake_case`; every parameter schema rejects unknown properties.
- Tools that only read set the annotation `readOnlyHint`.
- A tool that changes data declares `_meta["homebuddy/confirmation"]`: `"none"` to run directly, or
  the name of its preview tool. A changing tool without this value is never offered to the model.
- A preview tool is read-only, takes the same parameters, and returns
  `{ "title": string, "items": (string | { "text": string, "details"?: string })[], "arguments": object }`.
  The real tool later receives `arguments` exactly as returned, so bind versions or counts there.
- A read-only tool named `get_context` supplies the context that opens a conversation.
- Set `destructiveHint` on deletions so that the confirm button is marked as dangerous.
- Return readable error messages; the user hears them.

## 2. Embed the widget

Proxy `/voice/` of the product UI to `voicebuddy-app:8080`, keeping the path, and load it on pages of
signed-in users:

```html
<script type="module" src="/voice/widget.js"></script>
<homebuddy-voice></homebuddy-voice>
```

```js
await customElements.whenDefined('homebuddy-voice')
document.querySelector('homebuddy-voice').register({
  contract: 1,
  product: 'calendarbuddy',
  getToken: () => sessionToken(),          // null when signed out
  getView: () => ({ month: '2026-12' }),   // what the page shows
  pageActions: [{ name: 'show_calendar', description: 'Show a date', parameters: {}, run: (args) => {} }],
  onChanged: () => reload(),               // data changed
  onUnauthorized: () => signIn(),
})
```

The element uses the product's design tokens (`--color-primary`, `--color-surface`, and so on) and
reads no product storage. The product's `Content-Security-Policy` and `Permissions-Policy` must allow
the microphone and the connection to the provider as `homebuddy-voice` states.

### Place the button

The button floats in the lower right corner, and the element reserves room at the end of the page so
that the button hides no content. A product may change this with CSS custom properties on the element
or any of its ancestors. All three are optional.

| Property | Default | Sets |
|---|---|---|
| `--homebuddy-voice-right` | `16px` | Distance of the button from the right |
| `--homebuddy-voice-bottom` | `16px` | Distance of the button from the bottom |
| `--homebuddy-voice-space` | `88px` | Height the element reserves at the end of the page |

```css
.app-shell { --homebuddy-voice-right: 56px; --homebuddy-voice-bottom: 38px; --homebuddy-voice-space: 0px; }
```

Write the distances with a unit (`0px`, not `0`), because they are used inside `calc()`. The safe-area
insets are always added to them. A product that reserves less room must itself make sure that every
control can be moved out from under the button, for example with padding at the end of its scrolling
areas. Releases before these properties existed ignore them and keep the defaults.

## 3. Register it

Add `name=http://<api-container>:8080/mcp` to `VOICEBUDDY_PRODUCTS` in
[docker-compose.yml](../docker-compose.yml), and join `voicebuddy-app` and the product API on a new
internal network `<name>-voice`, the product UI on `voicebuddy-embed`. The product's tokens need the
audiences `voicebuddy` and its own.
