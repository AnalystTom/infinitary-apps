import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewProblems} from './lib/attestation.mjs'
const head='a'.repeat(40)
const steps=['review','test','document'].map(step=>({step,status:'completed'}))
const body=(overrides={})=>'<!-- no-mistakes-pipeline-attestation:v1 '+JSON.stringify({head_sha:head,producer:'infinitary',steps,live_validation:{verdict:'go',live:1,total:2},...overrides})+' -->'
test('Careful evidence must match the current version',()=>{
  assert.deepEqual(reviewProblems(body(),head,true),[])
  for(const input of ['',body()+body(),body({steps:[]}),body({head_sha:'b'.repeat(40)}),body({live_validation:{verdict:'no-go',live:1,total:1}}),body({live_validation:{verdict:'go',live:0,total:1}})])assert.equal(reviewProblems(input,head,true).length,1)
})
test('no surface is only valid for nonvisual changes',()=>{
  const report=body({live_validation:{verdict:'no-surface'}})
  assert.equal(reviewProblems(report,head,true).length,1)
  assert.deepEqual(reviewProblems(report,head,false),[])
})
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
test('the CI command rejects an empty PR description',()=>{
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('./pr-proof.mjs',import.meta.url)),'ci-comment','--base','HEAD','--body','/dev/null'],{encoding:'utf8'})
  assert.equal(result.status,1,result.stderr)
  assert.match(result.stdout,/Before and after/)
  assert.match(result.stdout,/Infinitary Careful/)
})
import {readFileSync} from 'node:fs'
test('drafts defer review while retaining description checks',()=>{
  const workflow=readFileSync('.github/workflows/pr-proof.yml','utf8')
  assert.ok(workflow.includes('PR_PROOF_DRAFT: ${{ github.event.pull_request.draft }}'))
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('./pr-proof.mjs',import.meta.url)),'ci-comment','--base','HEAD','--body','/dev/null'],{encoding:'utf8',env:{...process.env,PR_PROOF_DRAFT:'true'}})
  assert.equal(result.status,1,result.stderr)
  assert.match(result.stdout,/Before and after/)
  assert.doesNotMatch(result.stdout,/Infinitary Careful/)
})
