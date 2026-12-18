// Each press owns its stream, including while the browser requests permission.
export function createVoiceHold({getStream,makeRecorder,onStatus,onAudio,onError}){
  let active=null;
  function finish(session){
    clearTimeout(session.timer);
    if(session.rec?.state==='recording')session.rec.stop();
    session.stream?.getTracks().forEach(track=>track.stop());
  }
  function cancel(id){
    if(!active || (id!==undefined && active.id!==id))return;
    const session=active;
    active=null;
    finish(session);
    onStatus('');
  }
  function deliver(session){
    if(active!==session || !session.released || !session.blob)return;
    active=null;
    if(!session.blob.size || session.blob.size>2000000){
      onStatus('');
      onError('No pude usar ese audio. Probá con un mensaje más breve.');
    }else onAudio(session.blob);
  }
  async function start(id){
    if(active)return;
    const session={id};
    active=session;
    onStatus('Esperando micrófono…');
    try{
      session.stream=await getStream();
      if(active!==session){finish(session);return;}
      const rec=session.rec=makeRecorder(session.stream);
      const chunks=[];
      rec.ondataavailable=e=>chunks.push(e.data);
      rec.onerror=()=>{
        if(active!==session)return;
        cancel();
        onError('Falló la grabación. Volvé a intentarlo.');
      };
      rec.onstop=()=>{
        if(active!==session)return;
        if(!session.released && !session.limit){cancel();return;}
        session.blob=new Blob(chunks,{type:rec.mimeType.split(';')[0]});
        deliver(session);
      };
      rec.start();
      session.since=performance.now();
      onStatus('Grabando…');
      session.timer=setTimeout(()=>{
        session.limit=true;
        finish(session);
        onStatus('30 s · Soltá para enviar');
      },30000);
    }catch{
      if(active!==session)return;
      cancel();
      onError('No pude abrir el micrófono. Revisá los permisos o escribí tu consulta.');
    }
  }
  function release(id){
    if(!active || active.id!==id || active.released)return;
    const session=active;
    if(!session.rec || (!session.limit && performance.now()-session.since<300)){
      cancel();
      return 'short';
    }
    session.released=true;
    onStatus('Procesando…');
    finish(session);
    deliver(session);
  }
  return {start,release,cancel};
}
