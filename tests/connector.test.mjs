import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appearance } from '../appearance.mjs'

test('appearance accepts bounded, legible colors only, without commands or CSS values', () => {
  const dark = {type:'fdunav:appearance:1', surface:'#0a181e', text:'#d6e6df', accent:'#76d5cc', square:true, inset:14}
  assert.equal(appearance(dark).scheme,'dark')
  assert.equal(appearance({...dark,surface:'#ffffff',text:'#222222',accent:'#2044aa'}).scheme,'light')
  for (const change of [{surface:'url(x)'}, {text:'#0a181e'}, {accent:'red'}, {inset:25}, {inset:-1},
    {inset:1.5}, {square:1}, {type:'fdunav:connect'}]) {
    assert.equal(appearance({...dark,...change}),undefined)
  }
  assert.equal('command' in appearance({...dark,command:'unused'}),false)
})
