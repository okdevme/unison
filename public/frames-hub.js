// Introduces each Unison Player picture (`offer`, with the port its frames go to) to the frame relaying them from the
// video's tab (`claim`), by a token only those two know. See `src/player/pictures/relay-port.ts`.
const offers = new Map()
const claims = new Map()

globalThis.onconnect = (e) => {
  const client = e.ports[0]
  client.onmessage = ({ data, ports }) => {
    if (data.offer) {
      const claimant = claims.get(data.offer)
      if (claimant) {
        claims.delete(data.offer)
        claimant.postMessage({ token: data.offer }, ports)
      }
      else {
        offers.set(data.offer, ports[0])
      }
    }
    else if (data.claim) {
      const port = offers.get(data.claim)
      if (port) {
        offers.delete(data.claim)
        client.postMessage({ token: data.claim }, [port])
      }
      else {
        claims.set(data.claim, client)
      }
    }
    else if (data.drop) {
      offers.get(data.drop)?.close()
      offers.delete(data.drop)
      claims.delete(data.drop)
    }
  }
}
