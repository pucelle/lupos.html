import {UpdateQueue} from 'lupos'
import * as linkedom from 'linkedom'
import {Component, connectCustomElement, flushStyles, needsFlushStyles, render, RenderResult, reset_IN_SSR, reset_IN_SSR_PROD, resetOnPageInit, setSSRPaging, SSRPaging, waitHydrationGates} from '../../web/out'


// Cache page init callbacks.
const PageInitCallbacks: (() => void)[] = []

// Declare `onPageInit` for SSR environment.
function onPageInit(callback: () => void) {
	PageInitCallbacks.push(callback)
}

// Reset `onPageInit`.
resetOnPageInit(onPageInit)


// For SSR environment.
reset_IN_SSR(true)


/** 
 * Must unique each time.
 * Several `DOMForSSR` should not exist at same time.
 */
export class SSR {

	static domain: string = 'https://lupos.html'

	/** Set default domain for SSR. */
	static setDomain(domain: string) {
		this.domain = domain

		// Must set global location early before any SSR.
		globalThis.location = new URL(domain) as any
	}

	/** Check whether need to flush styles. */
	static get needsFlushStyles() {
		return needsFlushStyles
	}


	readonly uri: string
	readonly window: Window
	readonly document: Document

	private styleFlushed: boolean = false

	constructor(uri: string) {
		this.uri = uri
		this.window = this.initWindow()
		this.document = this.window.document

		// Clear ssr paging settings.
		setSSRPaging(null)
	}

	private initWindow(): Window {
		let win = linkedom.parseHTML('<!DOCTYPE html><html><head></head><body></body></html>') as unknown as Window
		let url = new URL(this.uri, SSR.domain)
		win.location = url as any
		globalThis.location = win.location

		// Because ssr mix with dev.
		reset_IN_SSR_PROD(url.searchParams.get('mode') === 'production')

		for (let callback of PageInitCallbacks) {
			callback()
		}

		return win
	}

	/** 
	 * Render a render result to HTML codes.
	 * Note it will not connect custom elements internal.
	 * Normally for testing.
	 */
	async render(toRender: RenderResult): Promise<string> {
		let rendered = render(toRender)
		await rendered.connectManually()

		await UpdateQueue.untilComplete()
		let html = this.formatHTML(getSerializationRoot(rendered.el).innerHTML)

		rendered.remove(true)

		return html
	}

	/** 
	 * Render a render result to HTML codes.
	 * Note it will not connect custom elements internal.
	 * `tagName` can be used to render to custom tag, for later hydration easier.
	 */
	async renderComponent(Com: typeof Component, tagName: string = 'div', promiseToWait: (() => Promise<any>) | null = null): Promise<string> {
		
		// Wait for gate promises resolved.
		let promise = waitHydrationGates()
		if (promise) {
			await promise
		}

		let com = new Com(document.createElement(tagName))
		await com.connectManually()
		await UpdateQueue.untilComplete()

		if (promiseToWait) {
			await promiseToWait()
		}

		com.el.setAttribute('ssr', '')
		let html = this.formatHTML(getSerializationRoot(com.el).outerHTML)

		com.remove()

		return html
	}

	private formatHTML(html: string) {
		return html.replace(/ (com)="\w*"(?=[^<>]*>)/g, ' $1')
			.replace(/ iid="\w*"(?=[^<>]*>)/g, '')
	}

	/** 
	 * Render document title, include `<title>` tag.
	 * Must after some components rendered, or will return `null`.
	 */
	renderTitle(): string | null {
		return this.document.head.querySelector('title')?.outerHTML ?? null
	}

	/** 
	 * Render all style codes which declared by css`...`.
	 * Although it can be called for multiple times, we would suggest
	 * you to import all components firstly, and render it for only once.
	 * 
	 * If `includeStyleTag` is `true`, will render `<style>...</style>`.
	 */
	renderStyles(includeStyleTag: boolean = false): string {
		
		// Flush styles after context initialized.
		if (!this.styleFlushed || needsFlushStyles) {
			flushStyles()
			this.styleFlushed = true
		}

		let style = this.document.head.querySelector('style[lupos]')
		if (!style) {
			return ''
		}

		style.removeAttribute('lupos')

		return this.formatHTML(includeStyleTag ? style.outerHTML : style.textContent)
	}

	/** Render a crawlable link to the next slice, retaining public query filters. */
	renderPagingLink(query = new URLSearchParams(), label?: string): string | null {
		if (SSRPaging && SSRPaging.current < SSRPaging.total) {
			let next = SSRPaging.current + 1
			let params = new URLSearchParams(query)
			params.set('page', String(next))

			let anchor = this.document.createElement('a')
			anchor.setAttribute('rel', 'next')
			anchor.setAttribute('href', '?' + params.toString())
			anchor.textContent = label ?? String(next)
			return anchor.outerHTML
		}

		return null
	}

	/** 
	 * Export whole document as string.
	 * Normally we would suggest you to render style and a entry component,
	 * and inject them to a html template.
	 */
	async toString(): Promise<string> {
		await this.connectCustomElements(this.document.body)
		await UpdateQueue.untilComplete()

		return getSerializationRoot(this.document).toString()
	}

	private async connectCustomElements(root: Node) {
		for (let el of this.walkCustomElements(root)) {
			let connected = await connectCustomElement(el)

			// Indicates it's come from ssr.
			if (connected) {
				el.setAttribute('ssr', '')
			}
		}
	}

	private *walkCustomElements(root: Node): Iterable<HTMLElement> {
		const walker = document.createTreeWalker(
			root,
			NodeFilter.SHOW_ELEMENT,
			{
				acceptNode(node: Element) {
					return node.localName.includes('-') 
						? NodeFilter.FILTER_ACCEPT 
						: NodeFilter.FILTER_SKIP
				}
			}
		)

		let currentNode;
		while (currentNode = walker.nextNode()) {
			yield currentNode as HTMLElement
		}
	}
}


/** Global attributes carrying meaning, accessibility or structured data in static HTML. */
const STATIC_GLOBAL_ATTRIBUTES = new Set([
	'id', 'title', 'lang', 'xml:lang', 'dir', 'role', 'hidden', 'inert', 'tabindex', 'translate',
	'itemscope', 'itemtype', 'itemprop', 'itemid', 'itemref',
	'nonce', 'integrity', 'crossorigin', 'referrerpolicy', 'about', 'content', 'datatype', 'inlist', 'prefix', 'property', 'rel', 'resource', 'rev', 'typeof', 'vocab',
])

/** Content and state attributes whose meaning depends on the HTML element. */
const STATIC_ELEMENT_ATTRIBUTES: Readonly<Partial<Record<string, readonly string[]>>> = {
	a: ['href', 'hreflang', 'name', 'target', 'download', 'type'],
	area: ['alt', 'href', 'hreflang', 'shape', 'coords', 'target', 'download'],
	audio: ['src', 'controls', 'muted', 'loop'],
	base: ['href', 'target'],
	blockquote: ['cite'],
	button: ['type', 'name', 'value', 'disabled', 'form', 'formaction', 'formmethod'],
	col: ['span'],
	colgroup: ['span'],
	data: ['value'],
	del: ['cite', 'datetime'],
	details: ['open', 'name'],
	dialog: ['open'],
	embed: ['src', 'type'],
	fieldset: ['disabled', 'form', 'name'],
	form: ['action', 'method', 'enctype', 'name', 'target', 'autocomplete', 'novalidate'],
	iframe: ['src', 'srcdoc', 'name', 'allow', 'sandbox', 'referrerpolicy'],
	img: ['src', 'alt', 'srcset', 'sizes', 'usemap', 'ismap'],
	input: ['type', 'name', 'value', 'checked', 'disabled', 'readonly', 'required', 'multiple', 'accept',
		'min', 'max', 'step', 'minlength', 'maxlength', 'pattern', 'placeholder', 'autocomplete', 'list', 'form', 'alt', 'src'],
	ins: ['cite', 'datetime'],
	label: ['for'],
	li: ['value'],
	link: ['href', 'hreflang', 'type', 'media'],
	map: ['name'],
	meta: ['name', 'charset', 'http-equiv'],
	meter: ['min', 'max', 'low', 'high', 'optimum', 'value'],
	object: ['data', 'type', 'name', 'usemap'],
	ol: ['start', 'reversed', 'type'],
	optgroup: ['disabled', 'label'],
	option: ['disabled', 'selected', 'value', 'label'],
	output: ['for', 'form', 'name'],
	progress: ['value', 'max'],
	q: ['cite'],
	script: ['type', 'src', 'nomodule', 'async', 'defer'],
	select: ['name', 'multiple', 'disabled', 'required', 'form', 'autocomplete'],
	source: ['src', 'srcset', 'sizes', 'media', 'type'],
	td: ['colspan', 'rowspan', 'headers'],
	textarea: ['name', 'placeholder', 'readonly', 'required', 'disabled', 'minlength', 'maxlength', 'form', 'autocomplete'],
	th: ['colspan', 'rowspan', 'headers', 'scope', 'abbr'],
	time: ['datetime'],
	track: ['kind', 'src', 'srclang', 'label', 'default'],
	video: ['src', 'poster', 'controls', 'muted', 'loop', 'playsinline'],
}

/** HTML containers and text wrappers that contribute nothing when empty in static content. */
const SSR_CLEAN_WRAPPERS = new Set([
	'a', 'abbr', 'article', 'aside', 'b', 'bdi', 'bdo', 'cite', 'code', 'del', 'div', 'em',
	'footer', 'header', 'i', 'ins', 'kbd', 'label', 'mark', 'p', 's', 'samp', 'section',
	'slot', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var',
])


/** Clean marked regions in the serialized copy only. */
function getSerializationRoot<T extends Element | Document>(root: T): T {
	let skipRoot = root.nodeType === Node.ELEMENT_NODE && (root as Element).hasAttribute('ssr-clean')
	if (!skipRoot && !root.querySelector('[ssr-clean]')) {
		return root
	}

	let copy = root.cloneNode(true) as T
	if (skipRoot) {
		cleanStaticContent(copy as Element)
	}
	else {
		for (let el of copy.querySelectorAll('[ssr-clean]')) {
			if (el.hasAttribute('ssr-clean')) {
				cleanStaticContent(el)
			}
		}
	}

	return copy
}

/** Keep semantic markup and text throughout a static subtree. */
function cleanStaticContent(el: Element) {
	let allowed = Object.prototype.hasOwnProperty.call(STATIC_ELEMENT_ATTRIBUTES, el.localName) ? STATIC_ELEMENT_ATTRIBUTES[el.localName] : undefined
	for (let name of el.getAttributeNames()) {
		if (!name.startsWith('aria-') && !STATIC_GLOBAL_ATTRIBUTES.has(name) && !allowed?.includes(name)) {
			el.removeAttribute(name)
		}
	}

	for (let node = el.firstChild; node;) {
		let next = node.nextSibling
		if (node.nodeType === Node.COMMENT_NODE) {
			node.remove()
		}
		else if (node.nodeType === Node.ELEMENT_NODE) {
			let child = node as Element
			if (child.localName === 'svg' || child.getAttribute('aria-hidden')?.toLowerCase() === 'true') {
				child.remove()
			}
			else {
				cleanStaticContent(child)
				pruneEmptyWrapper(child)
			}
		}

		node = next
	}
}

/** Preserve spaces between adjacent words when unwrapping an empty inline element. */
function pruneEmptyWrapper(el: Element) {
	if (el.firstElementChild || el.hasAttributes() || !SSR_CLEAN_WRAPPERS.has(el.localName)) {
		return
	}

	let text = el.textContent ?? ''
	if (text === '') {
		el.remove()
	}
	else if (/^[\t\n\f\r ]+$/.test(text)) {
		el.replaceWith(text)
	}
}
