export function reviewProblems(body,head,visual){
  const markers=[...body.matchAll(/<!-- no-mistakes-pipeline-attestation:v1 (.*?) -->/g)]
  if(markers.length!==1)return ['Provide one Infinitary Careful or no-mistakes review record for this commit.']
  let record
  try{record=JSON.parse(markers[0][1])}catch{return ['Malformed review record.']}
  if(!/^[a-f0-9]{40}$/.test(head)||record?.head_sha!==head)return ['Review is stale. Review the latest commit.']
  if(!Array.isArray(record.steps)||!['review','test','document'].every(step=>{
    const matches=record.steps.filter(item=>item?.step===step)
    return matches.length===1&&matches[0].status==='completed'
  }))return ['Review, testing and documentation must each be complete.']
  const live=record.live_validation
  if(!visual&&live?.verdict==='no-surface')return []
  if(live?.verdict!=='go'||!Number.isSafeInteger(live.live)||live.live<1||!Number.isSafeInteger(live.total)||live.total<live.live)return ['Live validation needs a go verdict and at least one passing observation.']
  return []
}
