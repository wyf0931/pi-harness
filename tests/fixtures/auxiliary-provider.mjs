// Keep the installed provider adapter, auth and catalog in the test. Redirect only its two paid endpoints.
const upstream = globalThis.fetch
globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (url.origin === 'https://openrouter.ai' &&
    ['/api/v1/chat/completions', '/api/v1/systemone'].includes(url.pathname)) {
    return upstream(new URL(url.pathname, process.env.PI_TEST_AUXILIARY_ORIGIN), options)
  }
  if (url.hostname !== '127.0.0.1') throw new Error('Fixture Host only allows local provider requests')
  return upstream(input, options)
}

const timeout = AbortSignal.timeout
AbortSignal.timeout = ms => timeout(ms === 60_000 ? 1500 : ms)
