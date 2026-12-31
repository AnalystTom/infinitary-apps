import {execFileSync} from 'node:child_process'
export function linkedIssues(body){
  return [...new Set(Array.from(body.matchAll(/\b(?:clos(?:e|es|ed)|fix(?:es|ed)?|resolv(?:e|es|ed))\s*:?\s+#(\d+)\b/gi),m=>Number(m[1])))]
}
export function duplicateDefects(body){
  const issues=linkedIssues(body)
  if(!issues.length)return []
  const rows=JSON.parse(execFileSync('gh',['pr','list','--state','open','--limit','1000','--json','number,closingIssuesReferences,body'],{encoding:'utf8',maxBuffer:64*1024*1024}))
  return rows.flatMap(row=>{
    const existing=new Set([...linkedIssues(row.body),...row.closingIssuesReferences.map(ref=>ref.number)])
    return issues.filter(id=>existing.has(id)).map(id=>'Issue #'+id+' already has open PR #'+row.number+'. Continue that PR.')
  })
}
