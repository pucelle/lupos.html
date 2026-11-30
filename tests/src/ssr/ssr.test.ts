import {css, Component, html, defineCustomElement, IN_SSR_PROD, onPageInit, RenderResult} from '../../../web/out'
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
