export function completionURL(endpoint: string) {
  const url = URL.parse(endpoint)
  if (
    !url ||
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw Error('Use an HTTPS endpoint or a local HTTP server.')
  url.pathname = url.pathname.replace(/\/+$/, '') || '/v1'
  url.pathname = url.pathname.replace(/\/(?:chat\/completions|models)$/, '') + '/chat/completions'
  return url.href
}
