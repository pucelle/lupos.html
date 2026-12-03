import {css, Component, html, HTMLMaker, defineCustomElement, IN_SSR_PROD, onPageInit, RenderResult} from '../../../web/out'
import {SSR} from '../../../ssr/out'
import {describe, it, expect} from 'vitest'


class SSRTest extends Component {

	static style = css`.ssr-test{color: red;}`

	protected render(): RenderResult {
		return html`<template class="ssr-test">SSR</template>`
	}
}

defineCustomElement('ssr-test', SSRTest)


export function cleanHTML(code: string) {
	return code.replace(/ iid="\d+"/g, '').replace(/ com=".+?"/g, '')
}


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
		expect(cleanHTML(rendered)).toBe('<div class="ssr-test" com>SSR</div>')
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
		expect(details.innerHTML).toBe('Green Iron<span aria-label="Armor"></span><a id="item"></a><br><input><div itemprop="score"><span>42</span></div>')
		expect(output.querySelector('#outside > span')).toBeTruthy()
		expect(body.querySelector('.row > slot')).toBeTruthy()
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
		expect(cleanHTML(rendered)).toBe('<ssr-test ssr class="ssr-test" com>SSR</ssr-test>')
	})

	it('ssr render style', async () => {
		let ssr = new SSR('/')
		let rendered = await ssr.renderStyles()
		expect(rendered).toBe('/* SSRTest */\n.ssr-test{color: red;}')
	})
})
