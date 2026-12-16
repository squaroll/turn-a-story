import { prepareCloudSave, readCloudSave, writeCloudSave } from './toy.js';
import { backupEntries, backupSections, backupSelection, parseCloudBackup, restoreBackup } from './cloud-backup.js';
import { projectPresetChoices } from './project-file.js';
import { promptNode } from './stage-library.js';
import { textLimits } from './text-limits.js';
import { h, button, modal, actionButton } from './ui.js';

export { saveToAlbum, supportsAlbum } from './toy.js';

export function openCloudSave({ getData, getStoreRevision, key, projectFor, presets, presetIds, commitStore, showProjects }) {
  let cloud;
  let loaded = false;
  let pending = false;
  let confirmation;
  let includeProgress = true;
  const selected = Object.fromEntries(Object.keys(backupSections).map(section => [section,new Set()]));
  const status = h('p',{ class:'status',role:'status' });
  const controller = new AbortController();
  const box = modal({ title:'B 站云存档',onClosing:() => controller.abort() });
  function nameOf({ section,id,value }) {
    if (section === 'wheelPresets') return value.title;
    if (section === 'runs') return projectFor(id)?.name || cloud?.snapshot.projects[id]?.name || id;
    if (section === 'projects' || value.name) return value.name;
    return (promptNode(value.path)?.name || value.path) + ' · 默认设置';
  }
  function check(label,checked,update,disabled = false) {
    return h('label',{ class:'row cloud-choice' },
      h('input',{ type:'checkbox',checked,disabled,onchange:event => update(event.target.checked) }),label);
  }
  function selectItem(section,id,enabled) {
    if (enabled) selected[section].add(id);
    else selected[section].delete(id);
    draw();
  }
  function choices() {
    const data = getData();
    const groups = { ...data,runs:Object.fromEntries(Object.entries(data.runs).filter(([id]) => presetIds.has(id))),
      promptLibrary:Object.fromEntries(Object.entries(data.promptLibrary).filter(([id,item]) => id !== item.path ||
        Object.hasOwn(item,'prompt') && item.prompt !== promptNode(item.path)?.prompt ||
        Object.hasOwn(item,'limit') && item.limit !== textLimits[item.path])) };
    const dependencies = new Set([...selected.projects].flatMap(id => {
      const project = data.projects[id];
      return project ? projectPresetChoices(project).filter(([id,path]) => data.promptLibrary[id]?.path === path)
        .map(([id]) => id) : [];
    }));
    return [
      h('p',{ class:'muted' },'每个账号保留一份云备份。勾选要保存的条目。'),
      ...Object.keys(backupSections).map(section => {
        const rows = backupEntries({ [section]:groups[section] }).map(row => {
          const dependency = section === 'promptLibrary' && dependencies.has(row.id);
          return check(nameOf(row) + (dependency ? ' · 所选项目依赖' : ''),
            dependency || selected[section].has(row.id),value => selectItem(section,row.id,value),pending || dependency);
        });
        return h('fieldset',{ class:'group' },h('legend',{},section === 'runs' ? '内置项目的游玩进度' : backupSections[section]),
          rows.length ? rows : h('small',{ class:'muted' },'没有可备份的条目。'),
          section === 'projects' ? check('同时保存所选项目的游玩进度',includeProgress,value => {
            includeProgress = value;
            draw();
          },pending) : null);
      }),
    ];
  }
  function draw() {
    const summary = cloud ? '云端备份 · ' + (cloud.manifest.savedAt ? new Date(cloud.manifest.savedAt).toLocaleString('zh-CN') : '旧存档无时间记录') +
      ' · ' + backupEntries(cloud.snapshot).length + ' 个条目' : loaded ? '云端还没有存档。' : pending ? '正在读取云存档…' : '云存档暂未读取。';
    const preview = confirmation?.preview();
    box.setBody(h('p',{},summary),preview?.body || choices(),status);
    box.setFoot(confirmation ? [
      button('取消',() => { confirmation = undefined; status.textContent = ''; draw(); },false,pending),
      h('span',{ class:'grow' }),actionButton(confirmation.label,() => void perform(confirmation.apply),pending || preview.disabled),
    ] : [
      !loaded && !pending ? button('重新读取',() => void perform(load)) : null,
      button('恢复到本机',requestRestore,false,pending || !cloud),h('span',{ class:'grow' }),
      actionButton('保存到云端',() => void perform(requestSave),pending || !loaded || !Object.values(selected).some(items => items.size)),
    ]);
  }
  function onLimit() { status.textContent = '云存档请求较多，正在等待重试…'; }
  async function perform(action) {
    if (pending) return;
    pending = true;
    status.classList.remove('error');
    status.textContent = '';
    draw();
    try { await action(); }
    catch (error) { status.textContent = error.message || '云存档操作失败，请重试。'; status.classList.add('error'); }
    finally { pending = false; if (!controller.signal.aborted) draw(); }
  }
  async function read() {
    const result = await readCloudSave(onLimit);
    if (result) result.snapshot = parseCloudBackup(result.snapshot,presets);
    return result;
  }
  async function load() { cloud = await read(); loaded = true; }
  async function checkCloud(expected) {
    const latest = await read();
    controller.signal.throwIfAborted();
    if (latest?.manifest.digest !== expected) {
      cloud = latest;
      confirmation = undefined;
      throw Error('云端备份发生变化，请重新预览和确认。');
    }
  }
  async function requestSave() {
    const { snapshot } = backupSelection(getData(),selected,includeProgress,presets);
    const rows = backupEntries(snapshot);
    if (!rows.length) throw Error('请至少选择一个条目。');
    const prepared = await prepareCloudSave(snapshot);
    const expected = cloud?.manifest.digest;
    const included = new Set(rows.map(row => row.key));
    const removed = cloud ? backupEntries(cloud.snapshot).filter(row => !included.has(row.key)) : [];
    confirmation = {
      label:cloud ? '确认替换备份' : '确认保存',
      preview:() => ({ body:[
        h('p',{},'将保存 ' + rows.length + ' 个条目。'),
        h('ul',{},rows.map(row => h('li',{},backupSections[row.section] + ' · ' + nameOf(row)))),
        removed.length ? h('div',{},h('p',{},'将从云端备份移出的条目'),h('ul',{},removed.map(row =>
          h('li',{},backupSections[row.section] + ' · ' + nameOf(row))))) : null,
      ] }),
      apply:async () => {
        status.textContent = '正在保存备份…';
        await checkCloud(expected);
        const manifest = await writeCloudSave(prepared,cloud?.manifest.count ?? 0,onLimit,() => checkCloud(expected));
        cloud = { manifest,snapshot };
        confirmation = undefined;
        status.textContent = '已保存到云端。';
      },
    };
  }
  function requestRestore() {
    const expected = cloud.manifest.digest;
    const snapshot = cloud.snapshot;
    const replace = new Set();
    const previewRevision = localStorage.getItem(key);
    function describe(section,value) {
      if (section === 'projects') return value.name + ' · ' + value.wheels.length + ' 个转盘 · ' + value.texts.length + ' 个文本栏';
      if (section === 'runs') return value.log.length + ' 条记录' + (value.updatedAt ? ' · ' + new Date(value.updatedAt).toLocaleString('zh-CN') : '');
      if (section === 'wheelPresets') return value.title + ' · ' + value.options.length + ' 个选项';
      return [value.name,value.path,value.limit && value.limit + ' 字',typeof value.prompt === 'string' && '提示词 ' + value.prompt.length + ' 字']
        .filter(Boolean).join(' · ');
    }
    confirmation = {
      label:'确认恢复',
      preview:() => {
        const { changes,warnings } = restoreBackup(getData(),snapshot,replace);
        return { body:[
          h('p',{},'同 ID 的条目有冲突时，默认保留本机。'),
          ...changes.map(row => {
            const label = backupSections[row.section] + ' · ' + nameOf(row);
            if (row.skipped) return h('p',{ class:'muted' },label + ' · 保留了不同版本的本机项目，跳过云端进度');
            if (row.conflict) return h('div',{ class:'group' },
              check('用云端覆盖 ' + label,replace.has(row.key),value => {
                if (value) replace.add(row.key);
                else replace.delete(row.key);
                draw();
              },pending),
              h('small',{ class:'muted' },'本机 · ' + describe(row.section,row.local)),
              h('small',{ class:'muted' },'云端 · ' + describe(row.section,row.value)));
            return h('p',{},label + (row.same ? ' · 内容相同，跳过' : ' · 将恢复'));
          }),
          warnings.length ? h('ul',{ class:'status' },warnings.map(warning => h('li',{},warning))) : null,
        ],disabled:!changes.some(row => row.apply) };
      },
      apply:async () => {
        const before = localStorage.getItem(key);
        if (before !== previewRevision || before !== getStoreRevision()) throw Error('本机存档发生变化，请刷新页面后重新预览。');
        const beforeData = JSON.stringify(getData());
        const plan = restoreBackup(getData(),snapshot,replace);
        status.textContent = '正在恢复备份…';
        await checkCloud(expected);
        if (localStorage.getItem(key) !== before || JSON.stringify(getData()) !== beforeData) {
          throw Error('本机存档发生变化，请刷新页面后重新预览。');
        }
        commitStore(plan.next);
        confirmation = undefined;
        showProjects();
        status.textContent = '已恢复选定条目。';
      },
    };
    draw();
  }
  void perform(load);
}
