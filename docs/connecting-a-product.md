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
  `{ "title": string, "items": (string | Item)[], "arguments": object }`, where `Item` is
  `{ "text": string, "details"?: string, "fields"?: { "label": string, "value": string }[] }`.
  The real tool later receives `arguments` exactly as returned, so bind versions or counts there.
- A preview that cannot accept the parameters answers with a tool error (`isError`) and readable text.
  No window opens, and the assistant corrects itself.
- A read-only tool named `get_context` supplies the context that opens a conversation.
- Set `destructiveHint` on deletions so that the confirm button is marked as dangerous.
- Return readable error messages; the user hears them.

### Critical or review

A tool with a preview is **critical** by default: a window lists what will happen, only a press on
**Confirm** runs it, and 60 seconds without a decision discard it.

A tool may instead declare a **review** with `_meta["homebuddy/confirmation-kind"]: "review"`, beside the
name of its preview. The window then also accepts a spoken agreement, and confirms by itself after
15 seconds in which nothing is heard from the user. Once anything is heard, understood or not, it waits
for a spoken agreement or a press. Declare it only for a tool that adds something and
whose result is easy to undo. Never declare it for a tool that deletes, changes a whole series, or discards
data: a review on a tool with `destructiveHint` is treated as critical, as is any unknown kind. One critical
call makes the whole window of a request critical.

Describe in `fields` everything the user needs to judge the record, in the order in which it should be read,
such as when, who, and where. `text` stays the heading of the item. Values are shown as plain text with
their line breaks, never as HTML, and long ones scroll. voiceBuddy leaves out fields whose label or value is
not a string.

```json
{
  "title": "New appointment",
  "items": [{ "text": "Meeting", "fields": [
    { "label": "When", "value": "Wed 30 Dec 2026, 15:15 to 16:15" },
    { "label": "Participants", "value": "General" }
  ] }],
  "arguments": { "title": " Meeting ", "start": "2026-12-30T15:15", "allDay": false, "end": "2026-12-30T16:15", "participantIds": [] }
}
```

voiceBuddy before this kind of confirmation ignores it, asks for a press, and shows no `fields`. A product
whose details are only in `fields` therefore needs a voiceBuddy that knows them.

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
  onConversation: (active) => {},          // optional: a conversation has begun or ended
})
```

The element uses the product's design tokens (`--color-primary`, `--color-surface`, and so on) and
reads no product storage. The product's `Content-Security-Policy` and `Permissions-Policy` must allow
the microphone and the connection to the provider as `homebuddy-voice` states.

### Place the button

The button floats in the lower right corner, and the element reserves room at the end of the page so
that the button hides no content. A product may change this with CSS custom properties on the element
or any of its ancestors. All of them are optional.

| Property | Default | Sets |
|---|---|---|
| `--homebuddy-voice-right` | `16px` | Distance of the button from the right |
| `--homebuddy-voice-bottom` | `16px` | Distance of the button from the bottom |
| `--homebuddy-voice-space` | `88px` | Height the element reserves at the end of the page |
| `--homebuddy-voice-size` | `56px` | Width and height of the button |
| `--homebuddy-voice-shift` | `0` | Moves the button to the right by a length or a share of its own width |
| `--homebuddy-voice-direction` | `row` | `column` puts the status line above the button |
| `--homebuddy-voice-status-width` | what fits beside the button | Greatest width of the status line |
| `--homebuddy-voice-background` | primary color, darker during a conversation | Fill of the button |
| `--homebuddy-voice-color` | white | The microphone |
| `--homebuddy-voice-ring` | primary color | Waves while listening and bars while speaking |

```css
.app-shell { --homebuddy-voice-right: 56px; --homebuddy-voice-bottom: 38px; --homebuddy-voice-space: 0px; }
```

A larger button in the middle of a bar at the lower end:

```css
.app-shell {
  --homebuddy-voice-size: 76px; --homebuddy-voice-right: 50%; --homebuddy-voice-shift: 50%; --homebuddy-voice-bottom: 18px;
  --homebuddy-voice-direction: column; --homebuddy-voice-status-width: min(320px, 100vw - 32px); --homebuddy-voice-space: 0px;
}
```

Waves and bars reach up to 20 px beyond the button. Write the distances with a unit (`0px`, not `0`), because they are used inside `calc()`. The safe-area
insets are always added to them. A product that reserves less room must itself make sure that every
control can be moved out from under the button, for example with padding at the end of its scrolling
areas. Releases before these properties existed ignore them and keep the defaults.

## 3. Register it

Add `name=http://<api-container>:8080/mcp` to `VOICEBUDDY_PRODUCTS` in
[docker-compose.yml](../docker-compose.yml), and join `voicebuddy-app` and the product API on a new
internal network `<name>-voice`, the product UI on `voicebuddy-embed`. The product's tokens need the
audiences `voicebuddy` and its own.
