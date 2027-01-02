import assert from 'node:assert/strict';

// Exercise both parts of the home page. Read real Worker responses rather
// than importing the source catalogue as a stub for client-side assertions.
export async function homeData(html,worker,env={}){
  const boot=JSON.parse(html.match(/id="gp-ssr-data"[^>]*>(.*?)<\/script>/s)[1]);
  assert.equal(boot.registry,'/'+boot.buildVersion+'/catalog.json');
  assert.ok(boot.catalog.length>=24&&boot.catalog.length<boot.gridIds.length);
  const read=async path=>{
    const result=await worker.fetch(new Request('https://example.org'+path),env,{waitUntil:p=>p.catch(()=>{})});
    assert.equal(result.status,200);
    return result.json();
  };
  const registry=await read('/edge-api/registry');
  const data=await read('/edge-api/grid?country='+boot.regionCode);
  assert.equal(registry.build,boot.buildVersion);
  assert.equal(data.build,boot.buildVersion);
  assert.equal(data.country,boot.regionCode);
  assert.deepEqual(new Set(registry.catalog.map(g=>g.id)),new Set(boot.gridIds));
  return {...boot,catalog:registry.catalog,gridPrices:data.gridPrices,ssrLiveMap:{...boot.ssrLiveMap,...data.ssrLiveMap}};
}
