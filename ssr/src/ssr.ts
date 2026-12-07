import {UpdateQueue} from 'lupos'
import * as linkedom from 'linkedom'
import {Component, connectCustomElement, flushStyles, needsFlushStyles, render, RenderResult, reset_IN_SSR, reset_IN_SSR_PROD, resetOnPageInit, setSSRPaging, SSRPaging, waitHydrationGates} from '../../web/out'
import {getSSRComponentHash} from '../../web/out/component/from-element'


/** Skip comments and raw text before matching component attributes on an opening tag. */
const HTML_TAG_PATTERN = /<!--[\s\S]*?-->|<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>|<[a-z][\w:.-]*(?:[^<>"']|"[^"]*"|'[^']*')*>/gi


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

		let com = await UpdateQueue.runUntilSettled(async () => {
			let component = new Com(document.createElement(tagName))
			await component.connectManually()
			return component
		}, promiseToWait ?? undefined)

		com.el.setAttribute('ssr', '')

		let container = document.createElement('div')
		container.append(com.el)
		let html = this.formatHTML(getSerializationRoot(container).innerHTML)

		com.remove()

		return html
	}

	/** Replace server component names with hashes and remove their private instance IDs. */
	private formatHTML(html: string): string {
		return html.replace(HTML_TAG_PATTERN, (tag, rawText) => {
			if (rawText || tag.startsWith('<!--')) {
				return tag
			}

			let iid = tag.match(/ iid="(\d+)"/)?.[1]
			if (!iid) {
				return tag
			}

			let hash = getSSRComponentHash(this.document, iid)
			
			return tag.replace(/ (com|iid)="[^"]*"/g, (_attribute, name) => {
				if (name === 'iid') {
					return ''
				}

				return hash ? ' com="' + hash + '"' : ' com'
			})
		})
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

		return includeStyleTag ? style.outerHTML : style.textContent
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

		return this.formatHTML(getSerializationRoot(this.document).toString())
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
	let references = collectStaticReferences(root)
	let consumers: Element[] = []
	let regions = skipRoot ? [copy as Element] : copy.querySelectorAll('[ssr-clean]')

	for (let el of regions) {
		if (el.hasAttribute('ssr-clean')) {
			cleanStaticContent(el, references, consumers)
			moveLinkedDetailsOutsideAnchor(el)
		}
	}

	// A fragment may be embedded in a page with additional external ID targets.
	if (consumers.length && copy.nodeType === Node.DOCUMENT_NODE) {
		removeMissingStaticReferences(copy as Document, consumers)
	}

	return copy
}

/** Keep links in static popup details outside their trigger anchor when HTML is parsed.
 * Append after template-owned siblings so hydration keeps their original positions.
 */
function moveLinkedDetailsOutsideAnchor(el: Element) {
	if (el.localName !== 'details' || !el.hasAttribute('hidden')) {
		return
	}

	let anchor = el.parentElement?.closest('a')
	if (!anchor || !el.querySelector('a')) {
		return
	}

	let parent = anchor.parentElement
	let enclosing = parent?.closest('a, p')
	
	while (enclosing) {
		parent = enclosing.parentElement
		enclosing = parent?.closest('a, p')
	}

	parent?.append(el)
}

/** ARIA references whose targets supply text to the serialized copy. */
const STATIC_TEXT_REFERENCES = ['aria-labelledby', 'aria-describedby']

/** Include consumers outside cleaned regions before any target is pruned. */
function collectStaticReferences(root: Element | Document): Set<string> {
	let selector = '[aria-labelledby], [aria-describedby]'
	let ids = new Set<string>()
	let collect = (el: Element) => {
		for (let name of STATIC_TEXT_REFERENCES) {
			for (let id of el.getAttribute(name)?.match(/\S+/g) ?? []) {
				ids.add(id)
			}
		}
	}

	if (root.nodeType === Node.ELEMENT_NODE && (root as Element).matches(selector)) {
		collect(root as Element)
	}
	for (let el of root.querySelectorAll(selector)) {
		collect(el)
	}
	if (root.nodeType === Node.ELEMENT_NODE) {
		for (let el of root.ownerDocument!.querySelectorAll(selector)) {
			collect(el)
		}
	}

	return ids
}

/** Keep valid ID tokens in authored order. Only a complete document can prove a target is missing. */
function removeMissingStaticReferences(doc: Document, consumers: Element[]) {
	let targets = new Set(Array.from(doc.querySelectorAll('[id]'), el => el.id))

	for (let el of consumers) {
		for (let name of STATIC_TEXT_REFERENCES) {
			let ids = el.getAttribute(name)?.match(/\S+/g)
			if (!ids) {
				continue
			}

			let valid = ids.filter(id => targets.has(id))
			if (valid.length === 0) {
				el.removeAttribute(name)
			}
			else if (valid.length !== ids.length) {
				el.setAttribute(name, valid.join(' '))
			}
		}
	}
}

/** Keep semantic markup and text throughout a static subtree. */
function cleanStaticContent(el: Element, references: Set<string>, consumers: Element[]) {
	let staticText = el.getAttribute('ssr-text')
	let allowed = Object.prototype.hasOwnProperty.call(STATIC_ELEMENT_ATTRIBUTES, el.localName) ? STATIC_ELEMENT_ATTRIBUTES[el.localName] : undefined
	for (let name of el.getAttributeNames()) {
		if (!name.startsWith('aria-') && !STATIC_GLOBAL_ATTRIBUTES.has(name) && !allowed?.includes(name)) {
			el.removeAttribute(name)
		}
	}

	if (staticText !== null) {
		el.textContent = staticText
		el.removeAttribute('role')
		el.removeAttribute('aria-label')
	}

	// JavaScript-only links and buttons have no activation behavior in the static copy.
	if (el.matches('div, span, slot, a:not([href])') && el.matches(':not([role]), [role="link"], [role="button"]')) {
		el.removeAttribute('tabindex')
		if (el.matches('[role="link"], [role="button"]')) {
			el.removeAttribute('role')
		}
	}

	if (el.hasAttribute('aria-labelledby') || el.hasAttribute('aria-describedby')) {
		consumers.push(el)
	}

	let linkPrefix: ChildNode | null = null
	for (let node = el.firstChild; node;) {
		let next = node.nextSibling
		if (node.nodeType === Node.COMMENT_NODE) {
			node.remove()
		}
		else if (node.nodeType === Node.ELEMENT_NODE) {
			let child = node as Element
			if (child.localName === 'svg' || child.getAttribute('aria-hidden')?.toLowerCase() === 'true') {
				preserveReferencedLabels(child, references, consumers)
				child.remove()
			}
			else {
				let textMarker = child.hasAttribute('ssr-text')
				cleanStaticContent(child, references, consumers)
				if (textMarker && !child.hasAttributes() && el.matches('a[href]') && child === el.firstChild) {
					linkPrefix = child.firstChild
				}
				pruneEmptyWrapper(child, textMarker)
			}
		}

		node = next
	}

	// A leading source label describes the relationship. The following name is the link.
	if (linkPrefix && Array.from(el.childNodes).some(node => node !== linkPrefix && node.textContent?.trim())) {
		el.before(linkPrefix)
	}
}

/** Keep explicitly referenced descriptions from removed artwork or hidden subtrees. */
function preserveReferencedLabels(el: Element, references: Set<string>, consumers: Element[]) {
	if (!references.size) {
		return
	}

	for (let target of [el, ...el.querySelectorAll('[id]')]) {
		if (!references.has(target.id)) {
			continue
		}

		let label = el.ownerDocument.createElement('span')
		label.hidden = true
		label.id = target.id
		label.textContent = target.getAttribute('aria-label') || target.getAttribute('alt')
			|| target.textContent?.trim() || target.getAttribute('title') || ''

		for (let name of ['lang', 'dir', ...STATIC_TEXT_REFERENCES]) {
			if (target.hasAttribute(name)) {
				label.setAttribute(name, target.getAttribute(name)!)
			}
		}

		el.before(label)
		consumers.push(label)
	}
}

/** Unwrap layout-only markup without joining words or discarding meaningful attributes. */
function pruneEmptyWrapper(el: Element, textMarker: boolean) {
	if (el.localName === 'img' && el.getAttribute('alt')?.trim() === ''
		&& el.getAttributeNames().every(name => ['alt', 'src', 'srcset', 'sizes'].includes(name))
		&& el.parentElement?.localName !== 'picture'
	) {
		el.remove()
		return
	}

	if (el.hasAttributes()) {
		return
	}

	if (textMarker || el.localName === 'span' || el.localName === 'slot'
		|| el.localName === 'div' && el.childNodes.length === 1 && el.firstElementChild?.localName === 'div'
	) {
		el.replaceWith(...el.childNodes)
		return
	}

	if (el.firstElementChild || !SSR_CLEAN_WRAPPERS.has(el.localName)) {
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
