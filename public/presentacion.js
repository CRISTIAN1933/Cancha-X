'use strict';

// El esquema describe el SQL unificado, no una inspección de la base desplegada.
const entities = {
  auth: {title:'Usuario', table:'Firebase Authentication · servicio externo', icon:'✳', x:620, y:25, description:'Gestiona la identidad y la sesión. El UID de Firebase se utiliza como texto en las tablas de CanchaX; Firebase no es una tabla ni una clave foránea de PostgreSQL.', fields:[
    ['UID','Identidad externa','texto','Identificador estable del usuario en Firebase.'],['correo','—','texto','Correo administrado por Firebase.'],['contraseña y sesión','—','Firebase Auth','Firebase gestiona la autenticación y recuperación.']
  ]},
  profiles:{title:'Perfil',table:'profiles',icon:'◉',x:340,y:150,description:'Datos de aplicación y tipo de cuenta vinculados lógicamente al UID de Firebase.',fields:[
    ['id','PK · UID','text','UID del usuario en Firebase.'],['full_name','—','text','Nombre completo.'],['phone','—','text','Teléfono; por defecto vacío.'],['account_type','—','text','jugador o propietario.'],['created_at','—','timestamptz','Fecha de creación.']
  ]},
  complexes:{title:'Complejo',table:'complexes',icon:'▦',x:625,y:265,description:'Instalación deportiva registrada por un propietario. El catálogo público muestra instalaciones activas.',fields:[
    ['id','PK','uuid','Identificador del complejo.'],['owner_id','UID','text','UID Firebase del propietario.'],['name','—','text','Nombre, entre 2 y 100 caracteres.'],['city','—','text','Ciudad.'],['address','—','text','Dirección.'],['phone','—','text','Teléfono del complejo.'],['description','—','text','Descripción.'],['active','—','boolean','Indica si está activo.'],['created_at','—','timestamptz','Creación.'],['updated_at','—','timestamptz','Última actualización.'],['latitude','—','double precision','Latitud para el mapa.'],['longitude','—','double precision','Longitud para el mapa.']
  ]},
  hours:{title:'Horario semanal',table:'opening_hours',icon:'◷',x:65,y:395,description:'Franja de apertura de un complejo para cada día configurado; un solo intervalo por día.',fields:[
    ['complex_id','PK · FK','uuid','Complejo al que pertenece; borrado en cascada.'],['weekday','PK','smallint','Día de la semana de 0 a 6.'],['opens_at','—','time','Hora de apertura.'],['closes_at','—','time','Hora de cierre, posterior a la apertura.']
  ]},
  courts:{title:'Cancha',table:'courts',icon:'▤',x:625,y:470,description:'Espacio deportivo que pertenece a un complejo, con precio, duración y características propias.',fields:[
    ['id','PK','uuid','Identificador de la cancha.'],['complex_id','FK','uuid','Complejo; borrado en cascada.'],['owner_id','UID','text','UID Firebase del propietario.'],['name','—','text','Nombre de la cancha.'],['type','—','text','Fútbol 5, 7, 8, 11, Futsal o Indoor.'],['price','—','numeric(12,2)','Precio no negativo por turno.'],['duration_minutes','—','integer','Duración: 30, 60, 90 o 120 minutos.'],['surface','—','text','Superficie de juego.'],['active','—','boolean','Si está activa.'],['details','—','text','Información adicional.'],['created_at','—','timestamptz','Creación.'],['updated_at','—','timestamptz','Última actualización.']
  ]},
  blocks:{title:'Bloqueo',table:'availability_blocks',icon:'⊘',x:340,y:400,description:'Intervalo no disponible. Puede afectar a una cancha o a todo el complejo.',fields:[
    ['id','PK','uuid','Identificador del bloqueo.'],['complex_id','FK','uuid','Complejo afectado; cascada.'],['court_id','FK · opcional','uuid','Cancha afectada; si es nulo, afecta a todo el complejo.'],['starts_at','—','timestamptz','Inicio del bloqueo.'],['ends_at','—','timestamptz','Fin posterior al inicio.'],['reason','—','text','Motivo opcional.']
  ]},
  images:{title:'Imagen de catálogo',table:'catalog_images',icon:'▧',x:1170,y:385,description:'Metadatos de una foto de complejo o de cancha. El archivo se guarda en Cloudflare R2.',fields:[
    ['id','PK','uuid','Identificador de la imagen.'],['owner_id','UID','text','UID del propietario.'],['complex_id','FK · única','uuid','Complejo opcional; cascada.'],['court_id','FK · única','uuid','Cancha opcional; cascada. Exactamente uno de estos dos campos debe estar informado.'],['storage_key','Única','text','Ruta del archivo en R2.'],['content_type','—','text','JPEG, PNG o WebP.'],['size_bytes','—','integer','Tamaño entre 1 byte y 5 MiB.'],['created_at','—','timestamptz','Fecha de subida.'],['updated_at','—','timestamptz','Último reemplazo.']
  ]},
  teams:{title:'Equipo',table:'teams',icon:'♟',x:65,y:650,description:'Equipo del jugador capitán, opcionalmente asociado a una reserva.',fields:[
    ['id','PK','uuid','Identificador del equipo.'],['captain_id','UID','text','UID Firebase del capitán.'],['name','—','text','Nombre, entre 2 y 80 caracteres.'],['category','—','text','Categoría deportiva.'],['shirt_color','—','text','Color de camiseta.'],['members','—','jsonb','Lista JSON de integrantes.'],['notes','—','text','Notas.'],['created_at','—','timestamptz','Creación.'],['updated_at','—','timestamptz','Última actualización.']
  ]},
  bookings:{title:'Reserva',table:'bookings',icon:'▣',x:625,y:685,description:'Turno de una cancha. Puede ser solicitado por un jugador o creado manualmente por el propietario.',fields:[
    ['id','PK','uuid','Identificador de la reserva.'],['court_id','FK','uuid','Cancha reservada; borrado restringido.'],['complex_id','FK','uuid','Complejo reservado; borrado restringido.'],['owner_id','UID','text','UID del propietario.'],['customer_id','UID · opcional','text','UID del jugador; nulo para reservas manuales.'],['customer_name','—','text','Nombre del cliente.'],['customer_email','—','text','Correo del cliente.'],['customer_phone','—','text','Teléfono del cliente.'],['team_id','FK · opcional','uuid','Equipo; al borrarlo queda nulo.'],['starts_at','—','timestamptz','Inicio del turno.'],['ends_at','—','timestamptz','Fin del turno.'],['price','—','numeric(12,2)','Precio fijado a partir de la cancha.'],['status','—','text','pendiente, confirmada o cancelada.'],['note','—','text','Nota del jugador.'],['created_at','—','timestamptz','Creación.'],['payment_status','—','text','no_pagado o pagado.'],['is_manual','—','boolean','Indica si la creó el propietario.'],['has_receipt','—','boolean','Indica si se adjuntó comprobante.']
  ]},
  payment:{title:'Datos de pago',table:'owner_payment_details',icon:'$',x:930,y:150,description:'Opciones de transferencia y enlace opcional de Mercado Pago configurados por el propietario.',fields:[
    ['owner_id','PK · UID','text','UID Firebase del propietario.'],['transfer_account','—','text','Primer alias, CBU o CVU; compatibilidad.'],['recipient_name','—','text','Titular de la primera opción; compatibilidad.'],['payment_link','—','text','Enlace opcional de Mercado Pago.'],['transfer_options','—','jsonb','Lista de opciones con account y recipient.']
  ]},
  receipts:{title:'Comprobante',table:'payment_receipts',icon:'▧',x:930,y:800,description:'Metadatos del comprobante enviado para una reserva. El archivo reside en R2 y el comprobante no verifica el pago.',fields:[
    ['id','PK','uuid','Identificador del comprobante.'],['booking_id','FK','uuid','Reserva asociada; cascada.'],['uploader_id','UID','text','UID de quien lo subió.'],['storage_key','Única','text','Ruta del archivo en R2.'],['content_type','—','text','JPEG, PNG, WebP o PDF.'],['size_bytes','—','integer','Tamaño entre 1 byte y 5 MiB.'],['created_at','—','timestamptz','Fecha de envío.']
  ]},
  messages:{title:'Mensaje',table:'booking_messages',icon:'✉',x:340,y:800,description:'Mensaje de una conversación entre el jugador y el propietario de una reserva vinculada a un usuario.',fields:[
    ['id','PK','uuid','Identificador del mensaje.'],['booking_id','FK','uuid','Reserva asociada; cascada.'],['sender_id','UID','text','UID de quien envía el mensaje.'],['body','—','text','Contenido, entre 1 y 2000 caracteres.'],['created_at','—','timestamptz','Fecha de envío.']
  ]}
};

// Los extremos indican cuántos registros pueden corresponder a uno del otro extremo.
const relations = [
  ['auth','profiles','1 : 0..1','Un usuario de Firebase puede tener cero o un perfil; cada perfil usa el UID de un usuario. Referencia lógica.',true],
  ['auth','complexes','1 : 0..N','Un propietario puede registrar varios complejos; cada complejo guarda su UID. Referencia lógica.',true],
  ['auth','teams','1 : 0..N','Un jugador puede ser capitán de varios equipos; cada equipo guarda el UID de su capitán. Referencia lógica.',true],
  ['auth','payment','1 : 0..1','Un propietario puede tener una fila de datos de pago con varias opciones. Su clave es el UID. Referencia lógica.',true],
  ['auth','bookings','1 / 0..1 : 0..N','Cada reserva guarda un UID de propietario y, si no es manual, un UID de jugador. Un usuario puede aparecer en muchas reservas. Son dos referencias lógicas distintas.',true],
  ['bookings','payment','0..N : 0..1','Una reserva puede consultar los datos de pago de su propietario mediante el UID compartido. Es una relación lógica, no una FK entre estas tablas.',true],
  ['complexes','hours','1 : 0..N','Un complejo puede tener horarios para varios días; cada fila corresponde a un complejo y día.'],
  ['complexes','courts','1 : 0..N','Un complejo puede tener varias canchas; cada cancha pertenece a un complejo.'],
  ['complexes','blocks','1 : 0..N','Un complejo puede tener varios bloqueos; cada bloqueo pertenece a un complejo.'],
  ['courts','blocks','0..1 : 0..N','Un bloqueo puede apuntar a una cancha o a todo el complejo; una cancha puede tener varios bloqueos.'],
  ['complexes','images','0..1 : 0..1','Una imagen puede corresponder a un complejo, que tiene como máximo una imagen. Una imagen apunta al complejo o a una cancha, nunca a ambos.'],
  ['courts','images','0..1 : 0..1','Una imagen puede corresponder a una cancha, que tiene como máximo una imagen. Una imagen apunta a la cancha o a un complejo, nunca a ambos.'],
  ['courts','bookings','1 : 0..N','Una cancha puede tener muchas reservas; cada reserva pertenece a una cancha.'],
  ['complexes','bookings','1 : 0..N','Un complejo puede tener muchas reservas; cada reserva guarda el complejo de la cancha.'],
  ['teams','bookings','0..1 : 0..N','Una reserva puede tener un equipo o ninguno; un equipo puede aparecer en varias reservas.'],
  ['bookings','receipts','1 : 0..N','Una reserva puede tener varios comprobantes; cada comprobante pertenece a una reserva.'],
  ['bookings','messages','1 : 0..N','Una reserva puede tener varios mensajes; cada mensaje pertenece a una reserva. Las reservas manuales no tienen conversación.']
];
// Son representaciones educativas de consultas y vínculos, no mensajes físicos entre tablas.
const examples = {
  auth:[['Correo electrónico','ana@ejemplo.com'],['Contraseña','Cancha2030','password']],
  profiles:[['Nombre y apellido','Ana Pérez'],['Tipo de cuenta','Jugador'],['Teléfono','351 555 0100']],
  complexes:[['Complejo','El Parque'],['Ciudad','Córdoba'],['Dirección','Calle del Parque 100']],
  hours:[['Día','Lunes'],['Apertura','09:00'],['Cierre','23:00']],
  courts:[['Cancha','Cancha 1'],['Modalidad','Fútbol 5'],['Precio por turno','$20.000'],['Duración','60 minutos']],
  blocks:[['Alcance','Cancha 1'],['Fecha','10/10/2030'],['Horario','10:00 a 12:00'],['Motivo','Mantenimiento']],
  images:[['Imagen de cancha','cancha-1.webp'],['Formato','WebP'],['Ubicación','Cloudflare R2']],
  teams:[['Nombre del equipo','Los Amigos'],['Categoría','Fútbol 5'],['Integrantes','Ana y Luis']],
  bookings:[['Cancha','Cancha 1'],['Fecha y hora','12/10/2030 · 19:00'],['Equipo','Los Amigos'],['Estado','Pendiente']],
  payment:[['Alias','cancha.ejemplo'],['Titular','María López'],['Enlace de pago','Mercado Pago (opcional)']],
  receipts:[['Reserva','Cancha 1 · 12/10'],['Archivo','comprobante.pdf'],['Estado informado','Pagado · falta verificar']],
  messages:[['Reserva','Cancha 1 · 12/10'],['Mensaje','¿Hay estacionamiento?']]
};
const ownerExamples = {
  auth:[['Correo electrónico','maria@ejemplo.com'],['Contraseña','Cancha2030','password']],
  profiles:[['Nombre y apellido','María López'],['Tipo de cuenta','Propietario'],['Teléfono','351 555 0200']],
  bookings:[['Cliente','Carlos Gómez'],['Cancha','Cancha 1'],['Fecha y hora','12/10/2030 · 19:00'],['Origen','Reserva manual']]
};
const flows = {
  publico:{label:'Visitante público',steps:[
    {id:'complexes',description:'El visitante descubre un complejo activo en el catálogo público.'},
    {id:'courts',description:'Consulta las canchas publicadas del complejo.',incoming:[['complexes','Complejo: El Parque']]},
    {id:'images',description:'El catálogo muestra la foto publicada para la cancha.',incoming:[['courts','Cancha: Cancha 1']]}
  ]},
  jugador:{label:'Jugador',steps:[
    {id:'auth',description:'El jugador inicia sesión con Firebase. La contraseña no se guarda en PostgreSQL.'},
    {id:'profiles',description:'El UID de Firebase permite identificar su perfil.',incoming:[['auth','UID ficticio: jugador-ejemplo']]},
    {id:'teams',description:'El jugador organiza un equipo propio.',incoming:[['auth','UID del capitán: jugador-ejemplo']]},
    {id:'complexes',description:'Explora el catálogo público de complejos.'},
    {id:'courts',description:'Elige una cancha y consulta sus datos.',incoming:[['complexes','Complejo: El Parque']]},
    {id:'bookings',description:'Solicita el turno. El servidor fija precio y duración según la cancha.',incoming:[['courts','Cancha 1 · $20.000 · 60 minutos'],['teams','Equipo: Los Amigos'],['auth','UID ficticio: jugador-ejemplo']]},
    {id:'payment',description:'Con el UID del propietario guardado en la reserva, consulta sus opciones de pago.',incoming:[['bookings','UID del propietario: propietario-ejemplo']]},
    {id:'receipts',description:'Adjunta un comprobante. No verifica automáticamente la transferencia.',incoming:[['bookings','Reserva: Cancha 1 · 12/10']]},
    {id:'bookings',description:'El comprobante marca la reserva pagada; el propietario debe verificar el cobro.',incoming:[['receipts','Comprobante adjuntado: marca pagado']],fields:[['Cancha','Cancha 1'],['Fecha y hora','12/10/2030 · 19:00'],['Comprobante','Adjuntado'],['Estado de pago','Pagado · falta verificar']]},
    {id:'messages',description:'Jugador y propietario pueden conversar sobre la reserva.',incoming:[['bookings','Reserva: Cancha 1 · 12/10']]}
  ]},
  propietario:{label:'Propietario',steps:[
    {id:'auth',description:'El propietario inicia sesión con Firebase. La contraseña no se guarda en PostgreSQL.'},
    {id:'profiles',description:'El perfil identifica su tipo de cuenta.',incoming:[['auth','UID ficticio: propietario-ejemplo']]},
    {id:'complexes',description:'Registra un complejo asociado a su UID.',incoming:[['auth','UID ficticio: propietario-ejemplo']]},
    {id:'hours',description:'Configura un horario semanal para el complejo.',incoming:[['complexes','Complejo: El Parque']]},
    {id:'courts',description:'Crea una cancha con precio y duración.',incoming:[['complexes','Complejo: El Parque']]},
    {id:'blocks',description:'Bloquea un horario de la cancha o de todo el complejo.',incoming:[['complexes','Complejo: El Parque'],['courts','Cancha afectada: Cancha 1']]},
    {id:'bookings',description:'Crea una reserva manual con nombre, sin cuenta de jugador ni equipo.',incoming:[['courts','Cancha 1 · $20.000 · 60 minutos'],['complexes','Complejo: El Parque']]},
    {id:'payment',description:'Configura opciones de transferencia para sus reservas.',incoming:[['auth','UID ficticio: propietario-ejemplo']]},
    {id:'bookings',description:'El propietario abre otra reserva, solicitada por una jugadora.',incoming:[['courts','Cancha: Cancha 1']],fields:[['Cliente','Ana Pérez'],['Cancha','Cancha 1'],['Origen','Reserva de jugadora'],['Comprobante','Adjuntado']]},
    {id:'receipts',description:'En otra reserva hecha por un jugador, consulta el comprobante adjuntado.',incoming:[['bookings','Reserva de Ana · Cancha 1']]}
  ]}
};

const svgNS='http://www.w3.org/2000/svg';
const svg=document.getElementById('mer');
const info=document.getElementById('diagram-info');
const dialog=document.getElementById('entity-dialog');
const output=document.getElementById('simulation-output');
const exampleStatus=document.getElementById('example-status');
const stopButton=document.getElementById('stop-flow');
const flowStatus=document.getElementById('flow-status');
const flowStatusText=document.getElementById('flow-status-text');
const relationDetails=document.querySelector('.relation-details');
const motionReduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
let currentPhase=0, selectedExample=null, flowController=null, exampleController=null;
let playbackSpeed=0.1;
const speedControls=[...document.querySelectorAll('.flow-speed')];
speedControls.forEach(control=>control.addEventListener('change',()=>{
  playbackSpeed=Number(control.value);
  speedControls.forEach(other=>{other.value=control.value;});
  document.documentElement.style.setProperty('--dialog-in-duration',`${450/playbackSpeed}ms`);
  document.documentElement.style.setProperty('--dialog-out-duration',`${350/playbackSpeed}ms`);
  document.documentElement.style.setProperty('--signal-duration',`${450/playbackSpeed}ms`);
}));
document.documentElement.style.setProperty('--dialog-in-duration','4500ms');
document.documentElement.style.setProperty('--dialog-out-duration','3500ms');
document.documentElement.style.setProperty('--signal-duration','4500ms');
const edgeElements=[];
const nodeElements={};
document.querySelector('.relation-close').addEventListener('click',()=>{relationDetails.open=false;relationDetails.querySelector('summary').focus();});
document.addEventListener('click',event=>{if(relationDetails.open&&!relationDetails.contains(event.target))relationDetails.open=false;});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&relationDetails.open){event.preventDefault();relationDetails.open=false;relationDetails.querySelector('summary').focus();}});
const element=(name,attrs={})=>{const el=document.createElementNS(svgNS,name);Object.entries(attrs).forEach(([key,value])=>el.setAttribute(key,value));return el;};
function say(text){info.textContent=text;}
function edgePath(a,b){
  if(a==='auth'&&b==='bookings')return 'M 810 80 Q 1090 380 815 722';
  if(a==='complexes'&&b==='bookings')return 'M 815 302 Q 1000 500 815 722';
  if(a==='bookings'&&b==='payment')return 'M 815 705 Q 1320 650 1025 224';
  const start=entities[a], end=entities[b], ax=start.x+95, ay=start.y+37, bx=end.x+95, by=end.y+37;
  const dx=bx-ax,dy=by-ay;
  const scaleA=1/Math.max(Math.abs(dx)/98,Math.abs(dy)/40);
  const scaleB=1/Math.max(Math.abs(dx)/98,Math.abs(dy)/40);
  return `M ${ax+dx*scaleA} ${ay+dy*scaleA} L ${bx-dx*scaleB} ${by-dy*scaleB}`;
}
relations.forEach(([a,b,label,description,logical],index)=>{
  const group=element('g',{class:`edge${logical?' logical':''}`,tabindex:'0',role:'button','aria-label':`${entities[a].title} y ${entities[b].title}: ${description}`});
  const path=element('path',{d:edgePath(a,b),class:'edge-line'});
  const hit=element('path',{d:edgePath(a,b),class:'edge-hit'});
  const text=element('text',{class:'edge-label','text-anchor':'middle'});
  const title=element('title');title.textContent=description;
  group.append(path,hit,text,title);svg.append(group);
  const point=path.getPointAtLength(path.getTotalLength()*(index%2?0.57:0.43));
  text.setAttribute('x',point.x);text.setAttribute('y',point.y-5);text.textContent=label;
  const explain=()=>say(`${entities[a].title} ↔ ${entities[b].title} · ${label}. ${description}`);
  group.addEventListener('mouseenter',explain);group.addEventListener('focus',explain);group.addEventListener('click',explain);
  group.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();explain();}});
  edgeElements.push({a,b,group,path});
  const li=document.createElement('li');
  const strong=document.createElement('strong');strong.textContent=`${entities[a].title} ↔ ${entities[b].title} (${label}): `;
  li.append(strong,document.createTextNode(description));document.getElementById('relation-list').append(li);
});
Object.entries(entities).forEach(([id,item])=>{
  const group=element('g',{class:'node',transform:`translate(${item.x} ${item.y})`,tabindex:'0',role:'button','aria-label':`${item.title}: ${item.description}`});
  const rect=element('rect',{width:'190',height:'74',rx:'9'});
  const icon=element('text',{x:'15',y:'29',class:'node-icon'});icon.textContent=item.icon;
  const title=element('text',{x:'43',y:'29',class:'node-title'});title.textContent=item.title;
  const sub=element('text',{x:'43',y:'50',class:'node-sub'});sub.textContent=id==='auth'?'Identidad externa':item.table;
  const tooltip=element('title');tooltip.textContent=item.description;
  group.append(rect,icon,title,sub,tooltip);svg.append(group);nodeElements[id]=group;
  const explain=()=>say(`${item.title} · ${item.description}`);
  group.addEventListener('mouseenter',explain);group.addEventListener('focus',explain);
  group.addEventListener('click',()=>{stopFlow();openEntity(id);});
  group.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();stopFlow();openEntity(id);}});
});
const actor=element('g',{class:'actor',visibility:'hidden','aria-hidden':'true'});
const actorCircle=element('circle',{r:'19'});
const figure=element('path',{d:'M 0 -11 a 4 4 0 1 0 0 8 a 4 4 0 1 0 0 -8 M 0 -2 v 9 M -7 2 L 0 -1 L 7 2 M 0 7 L -5 13 M 0 7 L 5 13',fill:'none',stroke:'#142117','stroke-width':'2.6','stroke-linecap':'round','stroke-linejoin':'round'});
actor.append(actorCircle,figure);svg.append(actor);
const packet=element('g',{class:'packet',visibility:'hidden','aria-hidden':'true'});
const packetCircle=element('circle',{r:'14'});const packetText=element('text',{y:'1'});packetText.textContent='✉';packet.append(packetCircle,packetText);svg.append(packet);

function abortError(){return new DOMException('Cancelado','AbortError');}
const cleanupSteps=[
  ['Termina el turno','La reserva permanece hasta que pasen 7 días desde su finalización. Después queda habilitada para la próxima limpieza programada.'],
  ['Supabase prepara la limpieza','La tarea guarda las rutas de archivos en una cola y elimina la reserva. Sus mensajes y metadatos de comprobantes se eliminan en cascada.'],
  ['Cloudflare limpia los comprobantes','El Worker elimina los archivos asociados de R2. Las fotos del catálogo no forman parte de esta limpieza.'],
  ['Reintentos y seguridad','Si falla un archivo, la cola conserva la tarea para reintentar. Se repite el barrido durante una hora para recoger subidas en curso.']
];
let cleanupIndex=0,cleanupTimer=null;
function showCleanup(index){
  cleanupIndex=Math.max(0,Math.min(cleanupSteps.length-1,index));
  document.querySelectorAll('[data-cleanup-step]').forEach((el,i)=>el.classList.toggle('active',i===cleanupIndex));
  document.getElementById('cleanup-step-label').textContent=`ETAPA 0${cleanupIndex+1} / 04`;
  document.getElementById('cleanup-step-title').textContent=cleanupSteps[cleanupIndex][0];
  document.getElementById('cleanup-step-text').textContent=cleanupSteps[cleanupIndex][1];
  document.getElementById('cleanup-prev').disabled=cleanupIndex===0;
  document.getElementById('cleanup-next').disabled=cleanupIndex===cleanupSteps.length-1;
}
function stopCleanup(){clearInterval(cleanupTimer);cleanupTimer=null;document.getElementById('cleanup-play').textContent='▶ Reproducir';}
document.getElementById('cleanup-play').addEventListener('click',()=>{
  if(cleanupTimer){stopCleanup();return;}
  showCleanup(0);document.getElementById('cleanup-play').textContent='■ Detener';
  cleanupTimer=setInterval(()=>{showCleanup(cleanupIndex+1);if(cleanupIndex===cleanupSteps.length-1)stopCleanup();},3500);
});
document.getElementById('cleanup-prev').addEventListener('click',()=>{stopCleanup();showCleanup(cleanupIndex-1);});
document.getElementById('cleanup-next').addEventListener('click',()=>{stopCleanup();showCleanup(cleanupIndex+1);});
showCleanup(0);
function wait(ms,signal){
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(abortError());return;}
    let remaining=ms,last=performance.now(),timer;
    function tick(){
      const now=performance.now();remaining-=(now-last)*playbackSpeed;last=now;
      if(remaining<=0){signal.removeEventListener('abort',cancel);resolve();return;}
      timer=setTimeout(tick,Math.min(50,remaining/playbackSpeed));
    }
    function cancel(){clearTimeout(timer);reject(abortError());}
    signal.addEventListener('abort',cancel,{once:true});
    timer=setTimeout(tick,Math.min(50,ms/playbackSpeed));
  });
}
function renderExample(fields){
  output.replaceChildren();
  fields.forEach(([label,,type])=>{
    const row=document.createElement('label');row.className='example-field';
    const title=document.createElement('span');title.textContent=label;
    const input=document.createElement('input');input.type=type||'text';input.readOnly=true;input.tabIndex=-1;
    input.autocomplete='off';input.placeholder='Esperando datos…';
    row.append(title,input);output.append(row);
  });
}
async function typeExample(fields,signal){
  renderExample(fields);
  const rows=[...output.querySelectorAll('.example-field')];
  for(let i=0;i<fields.length;i++){
    const [label,value]=fields[i],row=rows[i],input=row.querySelector('input');
    if(signal.aborted)throw abortError();
    exampleStatus.textContent=`Completando: ${label}`;
    row.classList.add('writing');input.placeholder='';
    input.scrollIntoView({block:'nearest',inline:'nearest',behavior:'auto'});
    if(motionReduced){input.value=value;await wait(800+value.length*65,signal);}else{
      await wait(350,signal);
      for(const character of value){if(signal.aborted)throw abortError();input.value+=character;await wait(65,signal);}
      await wait(450,signal);
    }
    row.classList.remove('writing');
  }
  exampleStatus.textContent='Ejemplo completo. Datos ficticios.';
}
function openEntity(id,description,fields=examples[id]){
  if(exampleController)exampleController.abort();
  selectedExample=fields;const item=entities[id];
  document.getElementById('dialog-kind').textContent=item.table.toUpperCase();
  document.getElementById('dialog-title').textContent=item.title;
  document.getElementById('dialog-description').textContent=item.description;
  document.getElementById('simulation-description').textContent=description||'Una muestra ficticia de cómo podría verse un registro.';
  const tbody=document.getElementById('dialog-fields');tbody.replaceChildren();
  item.fields.forEach(row=>{const tr=document.createElement('tr');row.forEach(value=>{const td=document.createElement('td');td.textContent=value;tr.append(td);});tbody.append(tr);});
  renderExample(fields);
  exampleStatus.textContent=flowController?'Preparando ejemplo…':'Presioná reproducir para completar los campos.';
  dialog.classList.toggle('flow-mode',Boolean(flowController));
  dialog.classList.remove('closing');
  if(!dialog.open)dialog.showModal();
}
document.getElementById('play-example').addEventListener('click',()=>{
  if(exampleController)exampleController.abort();
  exampleController=new AbortController();
  typeExample(selectedExample,exampleController.signal).catch(e=>{if(e.name!=='AbortError')console.error(e);});
});
function stopFlow(){
  if(flowController){flowController.abort();flowController=null;}
  if(exampleController){exampleController.abort();exampleController=null;}
  stopButton.hidden=true;flowStatus.hidden=true;actor.setAttribute('visibility','hidden');packet.setAttribute('visibility','hidden');
  document.getElementById('play-example').disabled=false;
  dialog.classList.remove('flow-mode','closing');
  document.querySelectorAll('.node.current,.edge.current,.node.visited,.edge.visited,.node.receiving,.edge.transmitting').forEach(el=>el.classList.remove('current','visited','receiving','transmitting'));
}
function closeDialog(){stopFlow();if(dialog.open)dialog.close();}
document.getElementById('close-dialog').addEventListener('click',closeDialog);
dialog.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();closeDialog();}});
dialog.addEventListener('cancel',e=>{e.preventDefault();closeDialog();});
function stopAndExplain(){closeDialog();say('Recorrido detenido. Explorá el modelo a tu ritmo.');}
stopButton.addEventListener('click',stopAndExplain);
document.getElementById('stop-flow-status').addEventListener('click',stopAndExplain);
function findRoute(from,to){
  const queue=[[from,[]]], visited=new Set([from]);
  while(queue.length){const [node,path]=queue.shift();if(node===to)return path;
    for(const edge of edgeElements){const next=edge.a===node?edge.b:edge.b===node?edge.a:null;
      if(next&&!visited.has(next)){visited.add(next);queue.push([next,[...path,{edge,reverse:edge.b===node}]]);}}
  }
  throw new Error(`No hay recorrido entre ${from} y ${to}`);
}
async function moveAlong(edge,reverse,signal,moving=actor){
  if(motionReduced){
    if(signal.aborted)throw abortError();
    const isPacket=moving===packet,activeClass=isPacket?'transmitting':'current';
    const length=edge.path.getTotalLength(),point=edge.path.getPointAtLength(reverse?0:length);
    edge.group.classList.add(activeClass);moving.setAttribute('visibility','visible');
    moving.setAttribute('transform',`translate(${point.x} ${point.y})`);
    try{await wait(650,signal);}finally{edge.group.classList.remove(activeClass);}
    if(!isPacket)edge.group.classList.add('visited');
    return;
  }
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(abortError());return;}
    const length=edge.path.getTotalLength(),duration=1900;
    let last=performance.now(),elapsed=0;
    const isPacket=moving===packet,activeClass=isPacket?'transmitting':'current';
    edge.group.classList.add(activeClass);moving.setAttribute('visibility','visible');
    let frame;
    function cancel(){cancelAnimationFrame(frame);edge.group.classList.remove(activeClass);reject(abortError());}
    signal.addEventListener('abort',cancel,{once:true});
    function tick(now){
      elapsed+=(now-last)*playbackSpeed;last=now;
      const progress=Math.min(elapsed/duration,1),point=edge.path.getPointAtLength(length*(reverse?1-progress:progress));
      moving.setAttribute('transform',`translate(${point.x} ${point.y})`);
      const wrap=document.getElementById('diagram-wrap');
      if(wrap.scrollWidth>wrap.clientWidth)wrap.scrollLeft=point.x*svg.clientWidth/1440-wrap.clientWidth/2;
      const bounds=moving.getBoundingClientRect();
      if(bounds.top<160||bounds.bottom>window.innerHeight-80)window.scrollBy({top:bounds.top-window.innerHeight/2,behavior:'auto'});
      if(progress<1){frame=requestAnimationFrame(tick);}else{
        signal.removeEventListener('abort',cancel);edge.group.classList.remove(activeClass);
        if(!isPacket)edge.group.classList.add('visited');
        resolve();
      }
    }
    frame=requestAnimationFrame(tick);
  });
}
function announce(message){flowStatusText.textContent=message;say(message);}
function showActor(id){
  const node=entities[id];
  actor.setAttribute('transform',`translate(${node.x+170} ${node.y+12})`);
  actor.setAttribute('visibility','visible');
  actor.scrollIntoView({block:'center',inline:'center',behavior:'auto'});
}
async function sendData(from,to,content,signal){
  const edge=edgeElements.find(item=>(item.a===from&&item.b===to)||(item.a===to&&item.b===from));
  if(!edge)throw new Error(`No hay relación directa entre ${from} y ${to}`);
  const message=`Datos: ${entities[from].title} → ${entities[to].title} · ${content}`;
  announce(message);nodeElements[from].classList.add('receiving');nodeElements[to].classList.add('receiving');
  try{
    await wait(650,signal);
    await moveAlong(edge,edge.b===from,signal,packet);
    await wait(800,signal);
  }finally{
    packet.setAttribute('visibility','hidden');
    nodeElements[from].classList.remove('receiving');nodeElements[to].classList.remove('receiving');
  }
}
async function playFlow(name){
  closeDialog();const controller=new AbortController();flowController=controller;const signal=controller.signal;
  stopButton.hidden=false;flowStatus.hidden=false;document.getElementById('stop-flow-status').hidden=false;
  document.getElementById('play-example').disabled=true;const flow=flows[name];let previous=null,completed=false;
  try{
    for(let i=0;i<flow.steps.length;i++){
      const {id,description,incoming=[],fields}=flow.steps[i];
      announce(`${flow.label} · Paso ${i+1} de ${flow.steps.length}: ${description}`);
      if(previous){for(const step of findRoute(previous,id)){await moveAlong(step.edge,step.reverse,signal);}}
      Object.values(nodeElements).forEach(el=>el.classList.remove('current'));
      nodeElements[id].classList.add('current','visited');showActor(id);
      await wait(1600,signal);
      for(const [from,content] of incoming)await sendData(from,id,content,signal);
      showActor(id);announce(`${flow.label} · Paso ${i+1} de ${flow.steps.length}: ${description}`);
      const example=fields||(name==='propietario'&&ownerExamples[id])||examples[id];
      openEntity(id,`${flow.label} · ${description}`,example);
      await wait(500,signal);
      await typeExample(example,signal);await wait(2500,signal);
      dialog.classList.add('closing');await wait(350,signal);
      if(dialog.open)dialog.close();dialog.classList.remove('closing','flow-mode');
      showActor(id);await wait(650,signal);
      previous=id;
    }
    announce(`Recorrido de ${flow.label.toLowerCase()} terminado. Los datos mostrados son ficticios.`);
    completed=true;
  }catch(e){if(e.name!=='AbortError'){console.error(e);say('No se pudo completar el recorrido. Intentá nuevamente.');}}
  finally{
    if(flowController===controller){
      if(completed){flowController=null;stopButton.hidden=true;document.getElementById('stop-flow-status').hidden=true;document.getElementById('play-example').disabled=false;}
      else{stopFlow();if(dialog.open)dialog.close();}
    }
  }
}
document.querySelectorAll('[data-flow]').forEach(button=>button.addEventListener('click',()=>playFlow(button.dataset.flow)));

const phases=[...document.querySelectorAll('.phase')],names=['EL PROYECTO','MER Y BASE DE DATOS','TECNOLOGÍA Y SEGURIDAD','DEMO'];
function showPhase(index){
  if(index<0||index>=phases.length)return;
  if(index!==2)stopCleanup();
  closeDialog();currentPhase=index;
  phases.forEach((phase,i)=>{phase.hidden=i!==index;phase.classList.toggle('active',i===index);});
  document.querySelectorAll('[data-phase]').forEach(button=>{if(Number(button.dataset.phase)===index)button.setAttribute('aria-current','step');else button.removeAttribute('aria-current');});
  document.getElementById('phase-count').textContent=`0${index+1} / 04`;
  document.getElementById('phase-name').textContent=names[index];
  document.getElementById('previous').disabled=index===0;
  document.getElementById('next').disabled=index===phases.length-1;
  window.scrollTo({top:0,behavior:motionReduced?'auto':'smooth'});
}
document.querySelectorAll('[data-phase]').forEach(button=>button.addEventListener('click',()=>showPhase(Number(button.dataset.phase))));
document.querySelectorAll('[data-go]').forEach(button=>button.addEventListener('click',()=>showPhase(Number(button.dataset.go))));
document.querySelector('.brand').addEventListener('click',event=>{event.preventDefault();showPhase(0);});
document.getElementById('previous').addEventListener('click',()=>showPhase(currentPhase-1));
document.getElementById('next').addEventListener('click',()=>showPhase(currentPhase+1));
showPhase(0);
