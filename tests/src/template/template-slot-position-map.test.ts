import * as lupos from '../../../web/out'
import {SlotPositionMap} from '../../../web/out/template/slot-position-map'
import {describe, it, expect} from 'vitest'


describe('Test SlotPositionMap', () => {

	function createFakePosition(): lupos.SlotPosition<any> {
		return new lupos.SlotPosition(lupos.SlotPositionType.AfterContent, new Text())
	}

	function createFakeTemplate() {
		return new lupos.Template({el: document.createElement('template'), position: createFakePosition()}, null, null)
	}

	it('keeps both neighbours linked when moving to the front, middle and end', () => {
		let map = new SlotPositionMap()
		let a = createFakeTemplate()
		let b = createFakeTemplate()
		let c = createFakeTemplate()
		let end = createFakePosition()
		map.addPosition(a, end)
		map.addPosition(b, end)
		map.addPosition(c, end)

		map.movePosition(c, end, a.startInnerPosition)
		expect(map.getPosition(c)).toBe(a.startInnerPosition)
		expect(map.getPosition(b)).toBe(end)

		map.movePosition(c, a.startInnerPosition, b.startInnerPosition)
		expect(map.getPosition(a)).toBe(c.startInnerPosition)
		expect(map.getPosition(c)).toBe(b.startInnerPosition)

		map.movePosition(c, b.startInnerPosition, end)
		expect(map.getPosition(a)).toBe(b.startInnerPosition)
		expect(map.getPosition(b)).toBe(c.startInnerPosition)
		expect(map.getPosition(c)).toBe(end)

		map.deletePosition(a, b.startInnerPosition)
		map.deletePosition(c, end)
		expect(map.getPosition(a)).toBeUndefined()
		expect(map.getPosition(b)).toBe(end)
		expect(map.getPosition(c)).toBeUndefined()
	})

	it('SlotPositionMap', async () => {
		let m = new SlotPositionMap()

		let t1 = createFakeTemplate()
		let t2 = createFakeTemplate()
		let p = createFakePosition()

		m.addPosition(t1, p)
		expect(m.getPosition(t1)).toBe(p)

		m.addPosition(t2, p)
		expect(m.getPosition(t1)).toBe(t2.startInnerPosition)
		expect(m.getPosition(t2)).toBe(p)

		m.deletePosition(t2, p)
		expect(m.getPosition(t1)).toBe(p)
		expect(m.getPosition(t2)).toBe(undefined)
	})
})
