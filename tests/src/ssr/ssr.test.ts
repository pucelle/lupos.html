import {css, Component, ComponentConstructor, html, HTMLMaker, defineCustomElement, IN_SSR_PROD, onPageInit, RenderResult, willHydrateFrom} from '../../../web/out'
import {SSR} from '../../../ssr/out'
import {asyncComputed, UpdateQueue} from 'lupos'
import {describe, it, expect} from 'vitest'


class SSRTest extends Component {

	static style = css`.ssr-test{color: red;}`

	protected render(): RenderResult {
		return html`<template class="ssr-test">SSR</template>`
	}
}

defineCustomElement('ssr-test', SSRTest)



describe('SSR', () => {
	it('uses the current request mode to select resources during page init', () => {
		let cdn = 'https://cdn.example.com'
		let root = ''

		onPageInit(() => {
			root = IN_SSR_PROD ? cdn : '/resources'
		})

		new SSR('/story?mode=production')
		expect(root).toBe(cdn)

		new SSR('/story')
		expect(root).toBe('/resources')

		new SSR('/story?mode=production')
		expect(root).toBe(cdn)
	})

	it('ssr render', async () => {
		let ssr = new SSR('/')
		let rendered = (await ssr.render(html`<SSRTest />`))
		expect(rendered).toBe(`<div class="ssr-test" com="${SSRTest.HydrationHash}">SSR</div>`)
	})

	it('omits inline SVGs and aria-hidden subtrees only inside ssr-clean when serializing', async () => {
		let ssr = new SSR('/')
		let body = ssr.document.body
		body.innerHTML = '<i aria-hidden="true">Outside</i><svg id="outside"></svg><details ssr-clean hidden>'
			+ '<span aria-hidden="true"><b aria-hidden="false">Decoration</b></span>'
			+ '<section><svg><title>Map icon</title><path /></svg><i aria-hidden="TRUE">Icon</i><a aria-hidden="false" aria-label="Item" href="#item">Armor</a></section>'
			+ '</details>'

		let output = await ssr.toString()
		expect(output).toContain('<i aria-hidden="true">Outside</i>')
		expect(output).toContain('<section><a aria-hidden="false" aria-label="Item" href="#item">Armor</a></section>')
		expect(output).toContain('id="outside"')
		expect(output).not.toContain('Decoration')
		expect(body.querySelector('details svg title')!.textContent).toBe('Map icon')
		expect(body.querySelector('details b')!.textContent).toBe('Decoration')
	})

	it('serializes linked popup details outside their anchor without moving template siblings', async () => {
		let ssr = new SSR('/')
		let body = ssr.document.body
		body.innerHTML = '<section><a href="#quest=1">Quest</a><span>Next</span></section>'
		let trigger = body.querySelector('a')!
		let details = ssr.document.createElement('details')
		details.hidden = true
		details.setAttribute('ssr-clean', '')
		details.innerHTML = '<a href="#npc=2">Vendor</a>'
		trigger.append(details)

		let output = await ssr.toString()
		expect(output).toContain('<a href="#quest=1">Quest</a><span>Next</span><details hidden><a href="#npc=2">Vendor</a></details>')
		expect(details.parentElement).toBe(trigger)
	})

	it('prunes empty static wrappers while preserving labels, anchors and word boundaries', async () => {
		let ssr = new SSR('/')
		let body = ssr.document.body
		body.innerHTML = '<div id="outside"><span></span></div><details ssr-clean>'
			+ '<div class="row" data-id="42" onclick="noop()" custom-state="active"><slot><i aria-hidden="true">Icon</i><svg></svg></slot></div>'
			+ 'Green<span> </span>Iron<span aria-label="Armor"><svg></svg></span>'
			+ '<a id="item"></a><br><input><div itemprop="score"><span>42</span></div></details>'

		let output = ssr.document.createElement('div')
		output.innerHTML = await ssr.toString()
		let details = output.querySelector('details')!
		expect(details.innerHTML).toBe('Green Iron<span aria-label="Armor"></span><a id="item"></a><br><input><div itemprop="score">42</div>')
		expect(output.querySelector('#outside > span')).toBeTruthy()
		expect(body.querySelector('.row > slot')).toBeTruthy()
	})

	it('compacts source rows without changing word boundaries, links or meter values', async () => {
		let ssr = new SSR('/')
		let body = ssr.document.body
		body.innerHTML = '<details ssr-clean><div><div><div><a href="#npc=2"><div role="img" aria-label="Sold by" ssr-text="Sold by "></div><span>Lizbeth</span></a></div>'
			+ '<div role="link" tabindex="0"><slot><span> - </span></slot><span role="meter" aria-label="Drop Rate" aria-valuenow="4.2">4.2%</span></div></div></div>'
			+ '<img alt="" src="icon"><img alt="Portrait" src="portrait"><span lang="zh">甲</span><span> </span><span dir="rtl">ب</span></details>'

		let node = ssr.document.createElement('div')
		node.innerHTML = await ssr.toString()
		let details = node.querySelector('details')!
		expect(details.firstElementChild!.children).toHaveLength(2)
		expect(details.querySelector('a')!.parentElement!.innerHTML).toBe('Sold by <a href="#npc=2">Lizbeth</a>')
		expect(details.querySelector('slot, [ssr-text], [tabindex], [role="link"], img[alt=""]')).toBeNull()
		expect(details.querySelector('[role="meter"]')!.getAttribute('aria-valuenow')).toBe('4.2')
		expect(details.querySelector('img')!.getAttribute('alt')).toBe('Portrait')
		expect(details.textContent).toBe('Sold by Lizbeth - 4.2%甲 ب')
		expect(details.querySelector('[lang]')).toBeTruthy()
		expect(details.querySelector('[dir]')).toBeTruthy()
	})

	it('moves a link prefix only when a name remains after cleanup', async () => {
		let ssr = new SSR('/')
		let prefix = '<span ssr-text="Source "></span>'
		ssr.document.body.innerHTML = '<details ssr-clean>'
			+ '<a href="#one">' + prefix + ' <!--marker--><i aria-hidden="true">Hidden</i></a>'
			+ '<a href="#two">' + prefix + ' <span><b>Visible</b></span></a>'
			+ '</details>'

		let root = ssr.document.createElement('div')
		root.innerHTML = await ssr.toString()
		let [one, two] = root.querySelectorAll('a')
		expect(one.textContent?.trim()).toBe('Source')
		expect(two.textContent?.trim()).toBe('Visible')
		expect(two.previousSibling?.textContent).toBe('Source ')
	})

	it('keeps ARIA text targets across cleaned regions and preserves unresolved fragment references', async () => {
		let ssr = new SSR('/')
		ssr.document.body.innerHTML = '<b id="outside">External</b><a aria-describedby="tip">Outside reader</a>'
			+ '<details ssr-clean><a href="#map" aria-labelledby="outside missing icon" aria-describedby="absent">Map</a></details>'
			+ '<details ssr-clean><svg id="icon"><title>Map icon</title></svg>'
			+ '<div aria-hidden="true"><span id="tip" lang="zh">描述</span><b id="unused">Decoration</b></div></details>'

		let node = ssr.document.createElement('div')
		node.innerHTML = await ssr.toString()
		let link = node.querySelector('a[href]')!
		expect(link.getAttribute('aria-labelledby')).toBe('outside icon')
		expect(link.hasAttribute('aria-describedby')).toBe(false)
		expect(node.querySelector('#icon[hidden]')!.textContent).toBe('Map icon')
		expect(node.querySelector('#tip[hidden][lang="zh"]')!.textContent).toBe('描述')
		expect(node.querySelector('svg, #unused')).toBeNull()
		expect(ssr.document.body.querySelector('svg')).toBeTruthy()

		let fragment = await ssr.render(html`<details ssr-clean><span aria-labelledby="future">Item</span></details>`)
		expect(fragment).toContain('aria-labelledby="future"')
	})

	it('clones both sibling paths in an unwrapped SVG group', () => {
		new SSR('/')
		let maker = new HTMLMaker('<svg><g><path></path><path></path></g></svg>', true)
		let group = maker.make(undefined).childAt(0) as SVGGElement
		let paths = Array.from(group.children)

		expect(paths.map(path => path.localName)).toEqual(['path', 'path'])
		for (let element of [group, ...paths]) {
			expect(element.namespaceURI).toBe('http://www.w3.org/2000/svg')
		}

		paths[1].setAttribute('d', 'M 0 0 H 10')
		let nextGroup = maker.make(undefined).childAt(0) as SVGGElement
		expect(nextGroup.children).toHaveLength(2)
		expect(nextGroup.children[1].hasAttribute('d')).toBe(false)
	})

	it('ssr render component', async () => {
		let ssr = new SSR('/')
		let rendered = await ssr.renderComponent(SSRTest, 'ssr-test')
		let container = ssr.document.createElement('div')
		container.innerHTML = rendered
		let element = container.querySelector('ssr-test.ssr-test[ssr]')!
		expect(element.textContent).toBe('SSR')
		expect(element.getAttribute('com')).toBe(SSRTest.HydrationHash)
	})

	it('waits for async computed data and the render slots it creates', async () => {
		class AsyncContent extends Component {

			/** Simulate data that resolves after the initial component update. */
			@asyncComputed(async function() {
				await new Promise(resolve => setTimeout(resolve, 5))
				return 'Item ready'
			})
			private label: string | undefined = undefined

			protected override render() {
				return html`<div>${this.label ? this.renderLabel(this.label) : null}</div>`
			}

			/** Render the row after its source data also becomes available. */
			private async renderLabel(label: string) {
				await new Promise(resolve => setTimeout(resolve, 5))
				return html`<span>${label}</span>`
			}
		}

		let ssr = new SSR('/')
		let rendered = await ssr.renderComponent(AsyncContent)
		expect(rendered).toContain('<span>Item ready')
	})

	it('reuses matching tags and updates their literal class strings', () => {
		let ssr = new SSR('/')
		let host = ssr.document.createElement('div')
		host.innerHTML = '<div class="first second"></div><div class="second first" style="width:20px"></div>'
		let [matching, mismatched] = host.children

		let maker = new HTMLMaker('<div class="first second"></div><div class="first second"></div>')
		let locator = maker.make(host.childNodes)
		expect(locator.childAt(0)).toBe(matching)
		expect(locator.childAt(1)).toBe(mismatched)
		expect(host.lastElementChild!.getAttribute('class')).toBe('first second')
		expect(host.lastElementChild!.getAttribute('style')).toBe('width:20px')
	})

	it.each([false, true])('matches the component hash during hydration (dynamic: %s)', async dynamic => {
		class CraftIcon extends Component {
			protected override render() {
				return html`<template class="craft-icon" style="width:20px"><img alt=""><slot /></template>`
			}
		}

		class DropMarker extends Component {
			protected override render() {
				return html`<template class="drop-marker"><slot /></template>`
			}
		}

		class Page extends Component {
			useDropMarker: boolean = false

			protected override render() {
				if (dynamic) {
					let Icon = this.useDropMarker ? DropMarker : CraftIcon
					return html`<${Icon}><span>Caption</span></>`
				}

				return this.useDropMarker ? html`<DropMarker />` : html`<CraftIcon />`
			}
		}

		let ssr = new SSR('/?mode=production')
		let markup = await ssr.renderComponent(Page)
		let host = ssr.document.createElement('div')
		for (let useDropMarker of [false, true]) {
			host.innerHTML = markup
			let root = host.firstElementChild as HTMLElement
			let icon = root.firstElementChild!
			let hash = icon.getAttribute('com')
			expect(hash).toBe(CraftIcon.HydrationHash)

			willHydrateFrom(root, root.firstChild)
			let page = new Page(root)
			page.useDropMarker = useDropMarker
			await page.connectManually()
			await UpdateQueue.untilComplete()

			let updated = root.firstElementChild!
			if (useDropMarker) {
				expect(updated).not.toBe(icon)
				expect(updated.getAttribute('com')).toBe(DropMarker.HydrationHash)
				expect(updated.className).toBe('drop-marker')
				expect(updated.hasAttribute('style')).toBe(false)
				expect(updated.querySelector('img')).toBeNull()
				if (dynamic) {
					expect(updated.textContent).toBe('Caption')
				}
			}
			else {
				expect(updated).toBe(icon)
				expect(updated.getAttribute('com')).toBe(hash)
			}
			page.remove()
		}
	})

	it('keeps distinct declaration hashes on same-name components before and after serialization', async () => {
		class AnotherTest extends SSRTest {}
		Object.defineProperty(AnotherTest, 'name', {value: SSRTest.name})

		let ssr = new SSR('/?mode=production')
		let components = [new SSRTest(), new AnotherTest()]
		for (let component of components) {
			let hash = (component.constructor as ComponentConstructor).HydrationHash
			expect(hash).toMatch(/^[A-Za-z0-9_-]{4}$/)
			expect(component.el.getAttribute('com')).toBe(hash)
			component.appendTo(ssr.document.body)
		}

		let output = await ssr.toString()
		let hashes = Array.from(output.matchAll(/com="([A-Za-z0-9_-]{4})"/g), match => match[1])
		expect(new Set(hashes).size).toBe(2)
		expect(output).not.toContain(' iid=')
		for (let component of components) {
			let hash = (component.constructor as ComponentConstructor).HydrationHash
			expect(component.el.getAttribute('com')).toBe(hash)
			expect(component.el.hasAttribute('iid')).toBe(false)
			expect(hashes).toContain(hash)
			component.remove()
		}
	})

	it('ssr render style', async () => {
		let ssr = new SSR('/')
		let rendered = await ssr.renderStyles()
		expect(rendered).toBe('/* SSRTest */\n.ssr-test{color: red;}')
	})
})
