<h1 align="left">
    <img src="https://github.com/pucelle/lupos.html/blob/master/images/logo.png?raw=true" width="32" height="32" alt="Lupos Logo" />
    Lupos.html
</h1>



## About

**lupos.html** is a library for building Component-Based Web User Interface, powered by [lupos](https://github.com/pucelle/lupos).



## Features

- Uses [lupos](https://github.com/pucelle/lupos) to track get and set operations of component's properties.
- Uses `html` Template Literal to describe component's rendering, and compile templates with hoisted codes for better performance.



## Examples

```ts
import {Component, css, html} from 'lupos.html'


export class Checkbox extends Component {

	static style = css`
		.checkbox{
			...
			&.checked{...}
		}
	`

	checked: boolean = false

	protected render() {
		return html`
			<template class="checkbox" 
				:class.checked=${this.checked}
				@click=${this.onClick}
			>
				<slot />
			</template>
		`
	}

	protected onClick() {
		this.checked = !this.checked
	}
}
```



## APIs

- **Slot contents within `${...}`**:
	- `` html`...` ``: HTML content.
	- An array of `` html`...` `` results: a list of HTML contents.
	- A primitive value: text content.
	- `Node`: a DOM node to move into the slot.
	- `Promise<AnyContentAbove>`: content that updates after the promise resolves. Access trackable properties before the first `await`; property access after it is not tracked.

- **Bindings**:
	- `:class`: bind element class names.
	- `:crossFadePair`: provide an element's bounding rectangle for a later crossfade transition. Use `null` to remove the pair.
	- `:html`: update an element's `innerHTML`; script elements and inline event attributes are removed.
	- `:ref`: reference an element, component, or binding through a property or callback.
	- `:style`: bind element style properties.
	- `:transition`: bind enter and leave transition.
	- `class NewBinding implements Binding {...}`: declare a custom binding.

- **Blocks**:
	- **await**: show default content until an asynchronous render result resolves.
		```html
		<lu:await ${AsyncContent}>DefaultContent</lu:await>
		```
		`AsyncContent` should resolve to any supported slot content. Access trackable properties before the first `await`. An immediate resolution skips the fallback. Without a fallback, the slot keeps its previous content until the replacement resolves. A retained slot applies results on reconnection. An active rejection clears the slot and reports a warning. Resolved values and rejections are applied through `UpdateQueue` after earlier parent updates. Use `UpdateQueue.runUntilSettled()` to wait for a render and its outstanding promises.

	- **DynamicComponent**: decide which component to render in runtime.
		```html
		<${DynamicComponent} />
		```
	- **for**: loop over an iterable object.
		```html
		<lu:for ${...}>${(item) => ...}</lu:for>
		```

		```html
		<lu:for ${item} of ${...}>...</lu:for>
		```
		Can add `key="id"` or `key=${item => item.id}` to preserve row DOM and component state across object replacement and reordering.
		When without a key, rows are matched by item identity.

	- **if**: conditionally render one branch.
		```html
		<lu:if ${...} cache>...</lu:if>
		<lu:elseif>...</lu:elseif>
		<lu:else>...</lu:else>
		```
	- **keyed**: replace the contents when the key changes.
		```html
		<lu:keyed ${...} cache>...</lu:keyed>
		```
	- **cache**: can restore previously rendered contents and states.
		```html
		<lu:cache>${...}</lu:cache>
		```
	- **switch**: switch control flow statements like which in javascript.
		```html
		<lu:switch ${...}>
			<lu:case ${...}>...</lu:case>
			<lu:default>...</lu:default>
		</lu:switch>
		```

- **Component**
	- `Component`: base class of all components.
	- `class NewComponent extends Component {...}`: declare a new component.
	- `defineCustomElement`: define a component as a custom element.
	- `Fragmented`: render a function independently from its parent component.
	- `render`: render content as a component-like object.

- **Template**
	- `` html`...` ``: html template literal to render html codes.
	- `` css`...` ``: css template literal to render css codes.

- **Transitions**:
	- Built-in transitions:
		- `blur`
		- `crossfade`
		- `draw`
		- `fade`
		- `fly`
		- `fold`
		- `frameRange`
	- `getEasingFunction`: get a map function by easing name.
	- `FrameLoop`: start a per-frame loop.
	- `PerFrameTransition`: play per-frame transition.
	- `WebTransition`: play web transition.
	- `Transition`: play defined web or per-frame transition.



## Template lifecycle

A slot sets `connected` to `false` before disconnecting its children. `beforeDisconnectCallback()` returns a promise if any child leaves asynchronously. The slot retains its content and resumes pending results when it reconnects.

`hasContentRendered()` returns `false` before rendering and for an empty list. `slot.clear()` cancels any pending request and removes the content while preserving the slot's connection. A result returned by `render()` can reuse the component previously found by `getAs()` while its element is detached.

Both `onWillDisconnect` and `will-disconnect` see `connected === false` before child parts disconnect. Removing the component from an update callback stops the remaining update notifications.

For a manually managed template, `leave()` starts disconnection so the owner can reconcile the range. Use `await template.recycleNodes()` to return its DOM nodes to the template for reuse. A projection range exposes `firstNode`, `lastNode`, `walkNodes()` and `moveTo(parent)`.


## SSR & Hydration

Import `SSR` from `lupos.html/ssr` to perform server-side rendering in Node.js, Bun, or worker environments. Importing the module also installs the DOM globals required by the renderer.

Render an entry component with `ssr.renderComponent()` and its CSS with `ssr.renderStyles()`, then interpolate both results into the final HTML document. `renderStyles()` returns CSS text by default; pass `true` to include the `<style>` element.

```ts
import {SSR} from 'lupos.html/ssr'


const ssr = new SSR('/products')
const content = await ssr.renderComponent(App, 'app-root')
const styles = ssr.renderStyles(true)
```

During hydration, object-form `:class` bindings and property-form style bindings can reconcile pre-rendered values. String and list forms of `:class` are not hydrate-able. An empty object passed to `:style` preserves pre-rendered inline styles because it contains no owned property names to remove.

You should also add following codes to your `webpack.config.js` to exclude outputting style (which SSR had rendered), and eliminate useless SSR codes.

```js
module: {
	rules: [
		{
			test: /\.js$/,
			loader: 'string-replace-loader',
			options: {
				multiple: [
					{
						search: /\bstatic style = .+/g, 
						replace: '',
					},
					{
						search: /\bIN_SSR(?!\s*[=\},])/g, 
						replace: 'false',
					},
				]
			}
		}
	]
}
```

You may need to set `"moduleResolution": "Bundler"` in `tsconfig.json` to import `lupos.html/ssr`.



## Development

Build the web and SSR packages, compile the tests, and run the full test suite:

```bash
npm run build
npm run build-test
npm test -- --run
```



## Production

You should config your bundle tool to eliminate `IN_SSR` by replacing it to `false`.



## More about

**lupos.html** was inspired by [lit-html](https://lit-html.polymer-project.org/) and [svelte](https://svelte.dev/).




## License

MIT


## DOM event bindings

Both `:on` and `?:on` are built in. The compiler imports `OnBinding` from `lupos.html` automatically. Import it yourself only when constructing a binding directly.

The compiler groups static event names on each element into one `Events` part. Native and delegated handlers stay installed when the element moves or is cached. Native listeners still receive explicit dispatch on a detached element. Delegated handlers normally receive bubbling events at the document. On a move between roots the runtime routes existing delegated handlers through the new document or a local listener in a shadow tree.

During enter, `:transition` sets `pointer-events: none` on the transitioning element. Controls can still receive focus and keyboard input. During leave, the subtree becomes inert (`inert` for HTML, `interactivity: inert` for SVG). Programmatically dispatched events still reach listeners. Each restriction lasts until the last overlapping transition of that phase finishes or is cancelled, then the previous state is restored.

A DOM or gesture `.once` listener fires once per registration, including across remounts. Replacing a dynamic callback preserves its registration. Changing its event configuration or explicitly disabling and enabling `?:on` creates a new registration. Disconnect cancels contacts, pending holds and tap history while preserving gesture listeners. Component events, including `@@`, use the component emitter.

```ts
return html`
    <button @click=${this.select} @mousedown.prevent=${this.press}>Select</button>
    <button @click.stop=${this.select}>Select locally</button>
`
```

Eligible DOM events bubble to a shared document listener. The `.stop` modifier automatically registers a native listener and stops propagation when the filters match. Use `.native` for non-bubbling synthetic events or when a listener must run before native handlers on ancestors. On a component tag, both `@click.stop` and `@click.native` listen directly on the host element even if the component declares `click`. Use `@@click` for the component emitter. Dynamic `:on` bindings can pass `{delegate: false}` as the third argument or include `'native'` in the fourth argument’s modifier list. Capture and passive modifiers also select native registration.

Run `npm run benchmark:events` after building the linked packages to compare both policies in Chromium. The benchmark uses the same compiled 200-button view in both cases. Its native run injects the opt-out in the served binding module. Heap figures estimate retained JavaScript memory per mounted view after forced collection and exclude native DOM memory.

## Touch gestures

Use `@tap.once`, `@double-tap`, `@hold:start`, `@hold:end`, `@slide`, `@slide:translate` and the start, transform and end phases of pinch zoom or pinch transform. Handlers receive the original `TouchEvent` followed by gesture-specific values. Use `:on` or `?:on` for configurable thresholds.

```ts
return html`
    <div @tap.once=${this.select}
        @slide=${(event, direction, start) => this.move(direction, start)}
        ?:on=${this.enabled, 'hold:start', this.openMenu, {becomeHoldAfterDuration: 350}}
    />
`
```

## Property bags

Use `:props` to set several properties on a native element or a component instance. The compiler imports the binding automatically. The shared `Props<T>` type from `lupos` selects writable public properties and excludes methods and internal names.

```ts
import type {Props} from 'lupos'
import {Component, html} from 'lupos.html'

class SearchBox extends Component {
    input: Props<HTMLInputElement> = {placeholder: 'Search', disabled: false}
    hint: Props<HTMLSpanElement> | null = null

    override render() {
        return html`
            <input :props=${this.input} .type=${'search'} />
            <span ?:props=${this.hint, this.hint}>Search by name</span>
        `
    }
}
```

On a component tag such as `<Badge :props=${this.badge} />`, use `Props<Badge>`. Explicit `.property` and `..property` inputs take priority in either order. Use one bag per tag. Changes to observed keys update the target even when the bag keeps its identity.

Only supplied keys are assigned. Removing a key or passing `null` or `undefined` leaves the current values unchanged. A false `?:props` guard skips evaluation of the bag. To reset a property, supply its desired value explicitly.
