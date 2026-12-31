import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,mkdirSync,writeFileSync,copyFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,extname} from 'node:path'

const git=(...args)=>execFileSync('git',args,{maxBuffer:128*1024*1024,stdio:['ignore','pipe','pipe']})
const digest=data=>createHash('sha256').update(data).digest('hex')
const source=()=>digest(git('ls-tree','-z','HEAD').toString('latin1').split('\0').filter(row=>!row.endsWith('\t.pr-proof')).join('\0'))
const isWeb=path=>/\.(tsx|jsx|vue|svelte|html?|css|scss|astro)$/i.test(path)||/(^|\/)(components|renderer|pages|views|ui|frontend)\/.*\.[jm]?[jt]sx?$/i.test(path)
const receipt='.pr-proof/recording.json'

export function recordingProblems(files,body){
  const web=files.some(f=>isWeb(f.path))
  if(!web && /^Nonvisual:\s*\S.+/mi.test(body))return []
  try{
    const record=JSON.parse(git('show','HEAD:'+receipt))
    if(record.source!==source())return ['Recording is stale. Run pr-proof record again.']
    if(!/^journey\.(webm|mp4|mov)$/.test(record.video)||!body.includes('.pr-proof/'+record.video)||digest(git('show','HEAD:.pr-proof/'+record.video))!==record.sha256)return ['Link the committed journey recording in Before and after.']
    if(web && !/^[a-f0-9]{64}$/.test(record.trace??''))return ['Browser changes need a Bombadil run on a disposable local test instance.']
    return []
  }catch{return ['Run pr-proof record VIDEO [DISPOSABLE_LOCAL_URL] and commit its .pr-proof files.']}
}

export async function record(video,target){
  const format=extname(video).toLowerCase()
  if(!['.webm','.mp4','.mov'].includes(format))throw Error('Use a WebM, MP4 or MOV recording.')
  const clean=()=>{if(git('status','--porcelain','--untracked-files=normal','--','.',':(exclude).pr-proof/**').length)throw Error('Commit the tested source first.')}
  clean()
  const frames=execFileSync('ffprobe',['-protocol_whitelist','file','-v','error','-count_frames','-select_streams','v:0','-show_entries','stream=nb_read_frames','-of','csv=p=0',video],{encoding:'utf8'})
  if(!(Number(frames)>1))throw Error('The recording must contain multiple video frames.')
  const result={source:source(),video:'journey'+format,sha256:digest(readFileSync(video))}
  if(target){
    const url=new URL(target)
    if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.search||url.hash)throw Error('Use a disposable loopback HTTP test instance without credentials.')
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(5000)})
    await response.body?.cancel()
    if(!response.ok)throw Error('The disposable test page is unavailable.')
    const dir=mkdtempSync(join(tmpdir(),'factory-'))
    try{
      const path=join(dir,'trace.bin')
      execFileSync('bombadil',['browser','test','--headless','--time-limit','15s','--exit-on-violation','--no-screenshots','--output-path',path,url.href],{stdio:'inherit',timeout:60000})
      const trace=readFileSync(path)
      if(!trace.length)throw Error('Empty Bombadil trace')
      result.trace=digest(trace)
    }finally{rmSync(dir,{recursive:true,force:true})}
  }
  clean()
  if(result.source!==source())throw Error('Source changed during verification.')
  mkdirSync('.pr-proof',{recursive:true})
  copyFileSync(video,'.pr-proof/'+result.video)
  writeFileSync(receipt,JSON.stringify(result,null,2)+'\n')
  console.log('[Journey recording](.pr-proof/'+result.video+')')
}
