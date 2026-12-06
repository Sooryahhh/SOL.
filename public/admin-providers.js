const field=document.getElementById('providers');
const legend=field.querySelector('legend');
const token=document.getElementById('token');
const load=document.getElementById('load');
const save=document.getElementById('save');
const status=document.getElementById('status');

async function manage(method){
  load.disabled=save.disabled=true;
  const configuration={headers:{Authorization:'Bearer '+token.value},method,cache:'no-store'};
  if(method==='POST'){
    configuration.headers['Content-Type']='application/json';
    configuration.body=JSON.stringify({enabled:[...field.querySelectorAll('input:checked')].map(input=>input.value)});
  }
  try{
    const response=await fetch('/api/admin/providers',configuration);
    const data=await response.json();
    if(!response.ok)throw Error(data.error);
    field.replaceChildren(legend);
    for(const id of data.approved){
      const label=document.createElement('label');
      const input=document.createElement('input');
      input.type='checkbox';input.value=id;input.checked=data.enabled.includes(id);
      label.append(input,' '+id);field.append(label,document.createElement('br'));
    }
    field.hidden=save.hidden=!data.approved.length;
    status.textContent=data.approved.length?(method==='POST'?'Saved for this instance.':'Select the providers to enable.'):
      'No approved providers are configured.';
  }catch(error){status.textContent=error.message;}
  finally{load.disabled=save.disabled=false;}
}
load.onclick=()=>manage('GET');
save.onclick=()=>manage('POST');
