import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BackendClient, BackendError, buildFuelStationQueryString, buildQueryString } from './client.js';

/** `fetch` de test : mémorise l'URL appelée et renvoie la réponse fournie. */
function stubFetch(response: Response): { fetchImpl: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => {
    calls.push(String(url));
    return response;
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function client(fetchImpl: typeof fetch): BackendClient {
  return new BackendClient({ baseUrl: 'http://backend', timeoutMs: 1000, fetchImpl });
}

describe('buildQueryString', () => {
  it('n\'envoie que les filtres renseignés', () => {
    assert.equal(buildQueryString({}), '');
  });

  // Le backend refuse tout paramètre inconnu et attend « deals=1 », pas
  // « dealsOnly=true » : la traduction se fait ici, une seule fois.
  it('traduit dealsOnly en deals=1', () => {
    assert.equal(buildQueryString({ dealsOnly: true }), '?deals=1');
    assert.equal(buildQueryString({ dealsOnly: false }), '');
  });

  it('omet la page 1, qui est le défaut du backend', () => {
    assert.equal(buildQueryString({ page: 1 }), '');
    assert.equal(buildQueryString({ page: 3 }), '?page=3');
  });

  it('sérialise les bornes de prix et le tri', () => {
    assert.equal(
      buildQueryString({ minPrice: 5, maxPrice: 50, sort: 'price_asc' }),
      '?min=5&max=50&sort=price_asc',
    );
  });

  it('échappe la recherche plein texte', () => {
    assert.equal(buildQueryString({ q: 'lessive & co' }), '?q=lessive+%26+co');
  });
});

describe('buildFuelStationQueryString', () => {
  // Le backend refuse tout paramètre inconnu : lat/lng, pas latitude/longitude.
  it('envoie toujours la position, sous les noms courts du backend', () => {
    assert.equal(buildFuelStationQueryString({ latitude: 45.76, longitude: 4.84 }), '?lat=45.76&lng=4.84');
  });

  it("n'ajoute que les filtres renseignés, enseigne échappée", () => {
    assert.equal(
      buildFuelStationQueryString({
        latitude: 45.76,
        longitude: 4.84,
        radiusKm: 5,
        fuel: 'gazole',
        sort: 'price',
        brand: 'E.Leclerc & Co',
      }),
      '?lat=45.76&lng=4.84&radiusKm=5&fuel=gazole&sort=price&brand=E.Leclerc+%26+Co',
    );
  });

  it('transmet la puissance minimale des bornes', () => {
    assert.equal(
      buildFuelStationQueryString({ latitude: 45.76, longitude: 4.84, fuel: 'electricite', minPowerKw: 50 }),
      '?lat=45.76&lng=4.84&fuel=electricite&minPowerKw=50',
    );
  });
});

describe('BackendClient', () => {
  it('préfixe les routes par /api/v1', async () => {
    const { fetchImpl, calls } = stubFetch(new Response('[]', { status: 200 }));

    await client(fetchImpl).listKeywords();

    assert.deepEqual(calls, ['http://backend/api/v1/keywords']);
  });

  it('échappe le mot-clé dans le chemin', async () => {
    const { fetchImpl, calls } = stubFetch(
      new Response(
        JSON.stringify({ items: [], total: 0, pageCount: 0, keywordTotal: 0, keywordDealCount: 0 }),
        { status: 200 },
      ),
    );

    await client(fetchImpl).searchProducts('lessive liquide', { dealsOnly: true });

    assert.deepEqual(calls, ['http://backend/api/v1/keywords/lessive%20liquide/products?deals=1']);
  });

  // POST /keywords répond 201 sans corps : parser du JSON sur une chaîne vide
  // ferait échouer un appel pourtant réussi.
  it('accepte une réponse de succès sans corps', async () => {
    const { fetchImpl } = stubFetch(new Response('', { status: 201 }));

    await client(fetchImpl).trackKeyword('café en grains');
  });

  it('transforme une erreur métier en BackendError typée', async () => {
    const { fetchImpl } = stubFetch(
      new Response(JSON.stringify({ code: 'KEYWORD_ALREADY_TRACKED', message: 'Déjà suivi' }), {
        status: 409,
      }),
    );

    await assert.rejects(client(fetchImpl).trackKeyword('lessive liquide'), (error: unknown) => {
      assert.ok(error instanceof BackendError);
      assert.equal(error.status, 409);
      assert.equal(error.code, 'KEYWORD_ALREADY_TRACKED');
      assert.equal(error.message, 'Déjà suivi');
      return true;
    });
  });

  it('garde le statut quand la réponse d\'erreur n\'est pas du JSON', async () => {
    const { fetchImpl } = stubFetch(new Response('<html>502</html>', { status: 502 }));

    await assert.rejects(client(fetchImpl).getDashboard(), (error: unknown) => {
      assert.ok(error instanceof BackendError);
      assert.equal(error.status, 502);
      assert.equal(error.code, null);
      return true;
    });
  });

  it('convertit un backend injoignable en erreur lisible', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;

    await assert.rejects(client(fetchImpl).getDashboard(), (error: unknown) => {
      assert.ok(error instanceof BackendError);
      assert.equal(error.code, 'BACKEND_UNREACHABLE');
      return true;
    });
  });

  it('signale un dépassement de délai', async () => {
    const fetchImpl = (async () => {
      const error = new Error('timed out');
      error.name = 'TimeoutError';
      throw error;
    }) as unknown as typeof fetch;

    await assert.rejects(client(fetchImpl).getDashboard(), (error: unknown) => {
      assert.ok(error instanceof BackendError);
      assert.equal(error.status, 504);
      return true;
    });
  });

  it('rend le backend indisponible sans lever, pour la sonde ready', async () => {
    const fetchImpl = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;

    assert.equal(await client(fetchImpl).isBackendReady(), false);
  });

  it('interroge /health/ready hors du préfixe de version', async () => {
    const { fetchImpl, calls } = stubFetch(new Response('{}', { status: 200 }));

    assert.equal(await client(fetchImpl).isBackendReady(), true);
    assert.deepEqual(calls, ['http://backend/health/ready']);
  });
});

describe('BackendClient — identité', () => {
  it('signe chaque appel au nom du compte configuré, avec un jeton refait à chaque fois', async () => {
    const seen: (string | null)[] = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get('authorization'));
      return new Response('[]', { status: 200 });
    }) as typeof fetch;
    let n = 0;
    const backend = new BackendClient({
      baseUrl: 'http://backend',
      timeoutMs: 1000,
      fetchImpl,
      authorization: () => `Bearer jeton-${++n}`,
    });

    await backend.listKeywords();
    await backend.trackKeyword('lessive');

    assert.deepEqual(seen, ['Bearer jeton-1', 'Bearer jeton-2']);
  });

  it('conserve les autres en-têtes de la requête', async () => {
    let contentType: string | null = null;
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      contentType = new Headers(init?.headers).get('content-type');
      return new Response('', { status: 201 });
    }) as typeof fetch;

    await new BackendClient({
      baseUrl: 'http://backend',
      timeoutMs: 1000,
      fetchImpl,
      authorization: () => 'Bearer x',
    }).trackKeyword('lessive');

    assert.equal(contentType, 'application/json');
  });
});
