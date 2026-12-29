const test=require('node:test'); const assert=require('node:assert/strict')
const S=require('../Settings.js'); const G=require('../SettingsGroups.js')
test('new typed defaults resolve and malformed values recover',()=>{
  const r=S.resolve('{"plugins":[{"id":"x","animationScale":"bad","weekStart":9,"lyrics":"yes","shelfPersist":"no","unknown":7}]}','x')
  assert.equal(r.settings.animationScale,100); assert.equal(r.settings.weekStart,1)
  assert.equal(S.resolve('{"plugins":[{"id":"x","weekStart":null}]}','x').settings.weekStart,1)
  assert.equal(r.settings.lyrics,false); assert.equal(r.settings.shelfPersist,true); assert.equal(r.settings.unknown,undefined)
  const m=S.merge({id:'x',unknown:7},{weekStart:0,animationScale:0,lyrics:true},'x')
  assert.equal(m.unknown,7); assert.equal(m.weekStart,0); assert.equal(m.animationScale,0); assert.equal(m.lyrics,true)
})
test('every group key belongs to one group and has a default',()=>{
  const seen=new Set(); assert.deepEqual(G.GROUPS.map(g=>g.id),['activities','appearance','media','calendar','shelf','system'])
  for(const g of G.GROUPS) for(const t of g.toggles){ assert.equal(seen.has(t.key),false); seen.add(t.key); assert.ok(t.key in S.DEFAULTS) }
  for(const k of ['media','webArt','calendar','reminders','shelf','hud','charging','messages','alerts','privacy','bluetooth','sansFont','edgeLight']) assert.ok(seen.has(k),k)
})
