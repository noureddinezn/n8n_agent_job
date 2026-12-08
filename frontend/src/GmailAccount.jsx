import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, LoaderCircle, Mail, RefreshCw, Unplug } from './Icons.jsx'
import { supabase } from './backend.js'

const safeColumns='id,email_address,status,scopes,token_expires_at,last_error,updated_at'
export default function GmailAccount({ onConnectionChange }) {
  const [account,setAccount]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [callbackError,setCallbackError]=useState('')
  const load=useCallback(async()=>{
    setBusy(true);setError('')
    try {
      const {data:{user},error:authError}=await supabase.auth.getUser()
      if(authError||!user)throw new Error('Sign in again to manage Gmail.')
      const {data,error}=await supabase.from('user_email_accounts').select(safeColumns).eq('user_id',user.id).eq('provider','gmail').maybeSingle()
      if(error)throw error
      setAccount(data)
    } catch(e){setError(e.message||'Could not load Gmail connection.')} finally{setBusy(false)}
  },[])
  useEffect(()=>{
    const params=new URLSearchParams(window.location.search),state=params.get('gmail')
    if(state){if(state==='connected')setNotice('Gmail connected successfully.');else setCallbackError(params.get('reason')||'Gmail connection failed.')
      params.delete('gmail');params.delete('reason');if(window.location.pathname==='/dashboard'&&!params.has('tab'))params.set('tab','profile');const query=params.toString();history.replaceState({},'',window.location.pathname+(query?'?'+query:'')+window.location.hash)}
    void load()
  },[load])
  async function connect(){
    setBusy(true);setError('')
    setCallbackError('');setNotice('')
    try {
      const {data,error}=await supabase.functions.invoke('gmail-oauth-start',{body:{}})
      if(error)throw error
      if(!data?.url)throw new Error('Gmail authorization URL was not returned.')
      window.location.assign(data.url)
    } catch(e){setError(e.message||'Could not start Gmail authorization.');setBusy(false)}
  }
  async function disconnect(){
    if(!window.confirm('Disconnect this Gmail account?'))return
    setBusy(true);setError('')
    try{const {error}=await supabase.functions.invoke('gmail-oauth-disconnect',{body:{}});if(error)throw error;setAccount(null);setNotice('Gmail account disconnected.');await onConnectionChange?.()}
    catch(e){setError(e.message||'Could not disconnect Gmail.')}finally{setBusy(false)}
  }
  const connected=account?.status==='connected'
  return <section className="card gmail-account" aria-labelledby="gmail-title">
    <header className="card-heading"><span className="card-icon"><Mail size={20}/></span><div><h3 id="gmail-title">Gmail Account Connection</h3><p className="muted">Send applications from your own Gmail account.</p></div></header>
    {busy&&!account&&<p className="muted"><LoaderCircle className="animate-spin" size={16}/> Checking connection…</p>}
    {account&&<div className="gmail-account-state"><div><strong>{account.email_address}</strong><span className={connected?'status status-active':'status status-paused'}>{connected?<CheckCircle2 size={15}/>:null}{account.status}</span></div>
      {!connected&&account.last_error&&<p className="notice notice-error">{account.last_error}</p>}
      {account.token_expires_at&&<p className="muted">Token expires {new Date(account.token_expires_at).toLocaleString()}</p>}
      <div className="gmail-actions"><button className="button button-primary" disabled={busy} onClick={()=>void connect()}><RefreshCw size={16}/>{connected?'Reauthorize Gmail':'Reconnect Gmail'}</button><button className="button button-secondary" disabled={busy} onClick={()=>void disconnect()}><Unplug size={16}/>Disconnect</button></div>
    </div>}
    {!account&&<button className="button button-primary" disabled={busy} onClick={()=>void connect()}><Mail size={16}/>Connect Gmail</button>}
    {(error||callbackError)&&<p className="notice notice-error" role="alert">{error||callbackError}</p>}{notice&&<p className="notice notice-success" role="status">{notice}</p>}
  </section>
}
