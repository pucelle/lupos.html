import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'


/** Run from lupos.html after building both linked packages and the test fixtures. */
const ROOTS = {
	html: 'web/out',
	lupos: 'node_modules/lupos/web/out',
	ff: 'node_modules/ff-kit/out',
	test: 'tests/out/benchmarks',
}


/** A separate profile for each policy keeps retained heap samples independent. */
const BROWSER = process.env.CHROME_PATH ?? [
	'C:/Program Files/Google/Chrome/Application/chrome.exe',
	'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
	'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
	'/usr/bin/chromium',
	'/usr/bin/google-chrome',
].find(existsSync)


/** Verify the selected backend using native registrations, outside timed batches. */
const PAGE = `<!doctype html><script type="importmap">
{"imports":{"lupos":"/lupos/index.js","lupos.html":"/html/index.js","ff-kit":"/ff/index.js"}}
</script><body><script type="module">
try {
	let {benchmark, mount} = await import('/test/events.js')
	let original = EventTarget.prototype.addEventListener
	let buttons = 0
	let roots = 0
	EventTarget.prototype.addEventListener = function(type, ...args) {
		if (['click', 'mousedown', 'mouseup'].includes(type)) {
			buttons += Number(this instanceof HTMLButtonElement)
			roots += Number(this === document)
		}
		return original.call(this, type, ...args)
	}
	let view = await mount()
	EventTarget.prototype.addEventListener = original
	view.remove()
	let result = await benchmark()
	await fetch('/result', {method: 'POST', body: JSON.stringify({buttons, roots, ...result})})
}
catch (error) {
	await fetch('/result', {method: 'POST', body: JSON.stringify({error: error.stack})})
}
</script>`


/** Use the same compiled template in both runs. Inject the opt-out only in the served copy. */
async function run(native) {
	let result = Promise.withResolvers()
	let profile = await mkdtemp(join(tmpdir(), 'lupos-events-'))
	let server = createServer(async (request, response) => {
		let url = request.url
		if (url === '/') {
			response.writeHead(200, {'Content-Type': 'text/html'}).end(PAGE)
			return
		}
		if (url === '/result' && request.method === 'POST') {
			let body = ''
			for await (let chunk of request) {
				body += chunk
			}
			response.end()
			result.resolve(JSON.parse(body))
			return
		}

		let match = /^\/(html|test|ff|lupos)\/([\w./-]+\.js)$/.exec(url)
		if (match && !url.includes('..')) {
			try {
				let code = await readFile(join(ROOTS[match[1]], match[2]), 'utf8')
				if (native && url === '/html/bindings/on.js') {
					code = code.replace('DOMEvents.on(el, type, handler, scope, options)',
						'DOMEvents.on(el, type, handler, scope, {delegate: false})')
				}
				response.writeHead(200, {'Content-Type': 'text/javascript'}).end(code)
				return
			}
			catch (error) {
				result.reject(error)
			}
		}
		response.writeHead(404).end()
	})

	let timer = setTimeout(() => result.reject(new Error('Benchmark timed out')), 60000)
	let browser
	try {
		await new Promise((resolve, reject) => {
			server.once('error', reject)
			server.listen(0, '127.0.0.1', resolve)
		})
		browser = spawn(BROWSER, [
			'--headless', '--disable-gpu', '--disable-background-networking', '--no-first-run',
			'--enable-precise-memory-info', '--js-flags=--expose-gc', '--user-data-dir=' + profile,
			'http://127.0.0.1:' + server.address().port,
		], {windowsHide: true, stdio: 'ignore'})
		browser.once('error', result.reject)
		browser.once('exit', code => result.reject(new Error('Browser exited ' + code)))
		let row = await result.promise
		if (row.error || row.buttons !== (native ? 600 : 0) || row.roots !== (native ? 0 : 3)) {
			throw new Error(JSON.stringify(row))
		}
		return row
	}
	finally {
		clearTimeout(timer)
		server.close()
		if (browser?.pid && browser.exitCode === null) {
			await new Promise(resolve => {
				browser.once('exit', resolve)
				browser.kill()
			})
		}
		await rm(profile, {recursive: true, force: true, maxRetries: 8, retryDelay: 200})
	}
}


if (!BROWSER) {
	throw new Error('Set CHROME_PATH to a Chromium browser.')
}
console.table({native: await run(true), delegated: await run(false)})
