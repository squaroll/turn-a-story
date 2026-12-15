import { libraryPresets, wheelFromPreset } from './preset-library.776af9dc1c00.js';

const ocId = 'demo-random-oc';
const genderId = 'oc-gender';

function updateOC(project) {
  const preset = libraryPresets().find(item => item.id === 'builtin-gender');
  const { options,artColors } = wheelFromPreset(preset);
  const wheel = { id:genderId,title:'性别',stage:project.wheels[0].stage,rules:[],live:false,artColors,
    options:options.map((option,index) => ({ ...option,id:genderId + '-' + (index + 1) })) };
  const note = { id:'oc-gender-note',kind:'wheelText',title:wheel.title,stage:wheel.stage,main:[wheel.id],secondary:[project.wheels[0].id] };
  const [firstWheel,...wheels] = project.wheels;
  const [firstNote,...texts] = project.texts;
  return { ...project,wheels:[firstWheel,wheel,...wheels],texts:[firstNote,note,...texts.map(item => item.kind === 'wheelText'
    ? { ...item,secondary:[...new Set([firstWheel.id,wheel.id,...(item.secondary || [])])] } : item)] };
}

export function updateExampleProject(project) {
  return project.id === ocId ? updateOC(project) : project;
}

export function nextExampleWheel(project,run) {
  const next = project.wheels.find(wheel => !run.results[wheel.id]);
  if (project.id === ocId && next?.id === genderId && run.pending?.wheel !== genderId && run.pending?.wheel) {
    return project.wheels.find(wheel => wheel.id === run.pending.wheel && !run.results[wheel.id]) || next;
  }
  return next;
}
