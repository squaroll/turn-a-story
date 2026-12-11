import { END, wheel, presets, parseTemplate, shortLabels, validate } from './core.js';
import { acts, prologueOptions, firstYearRoles, lifeOptions, revealDefaults, interactions, lifeBranches, keyRelation } from './example-data.js';

// Keep node and option IDs stable across reloads and builds.
function makeWheel(key, title, labels, fields = {}) {
  const result = { ...wheel(title, typeof labels === 'string' ? labels.split(' ') : labels), ...fields, id: key };
  result.options.forEach((option, index) => { option.id = key + '-' + (index + 1); });
  shortLabels(result);
  return result;
}

function project(key, name, mode, premise, wheels, extra = {}) {
  return { id: 'demo-' + key, name, mode, premise, wheels, start: wheels[0].id, template: '', sentences: [],
    builtin: true, settings: { undo: false, polish: false }, ...extra };
}

function fillExample() {
  const staff = '主持人 导演 编剧 摄像 厨师 保安 观察员A 观察员B'.split(' ');
  const guests = '嘉宾A 嘉宾B 嘉宾C 嘉宾D 嘉宾E 嘉宾F 嘉宾G 嘉宾H'.split(' ');
  const personalities = presets[0][1];
  // 16 个角色位各一个盘，共用一个互斥组：每局 16 种人格各出现一次。
  const wheels = [...staff, ...guests].map((role, index) =>
    makeWheel('cast-' + (index + 8), role, personalities, { group: 'cast' }));
  const byRole = new Map(wheels.map(w => [w.title, w]));
  const rotation = guests.map(role => byRole.get(role));
  let cursor = 0;
  const names = ['登台与第一次约会', '断电与物资', '分食与守夜', '投票与直升机', '高智商生存博弈', '末日里的真心', '规则与秩序', '极限大逃亡'];
  const scenes = acts.map((lines, act) => {
    let previous = [];
    // 通用槽只在嘉宾阵营内轮转，工作人员只从明确点名的槽位进入。
    const used = new Set();
    return lines.map((line, index) => {
      const [body, annotation] = line.split('⚠');
      const rule = annotation?.trim().split(' ').at(-1) || '';
      const [sentence] = parseTemplate(body.trim());
      Object.assign(sentence, { id: 'scene-' + act + '-' + index, act: names[act], rule });
      const slots = sentence.parts.filter(part => part.id);
      const bindings = slots.map((slot, i) => {
        const prior = rule === 'prevLast' ? previous.at(-1) : rule === 'prevAll' ? previous[i] : null;
        return prior || (slot.hint !== '任意' ? { kind: 'fixed', hint: slot.hint, wheel: byRole.get(slot.hint).id } : null);
      });
      const taken = new Set(bindings.filter(Boolean).map(slot => slot.wheel));
      for (const key of taken) used.add(key);
      slots.forEach((slot, i) => {
        slot.id = sentence.id + '-slot-' + i;
        const binding = bindings[i];
        if (binding) {
          Object.assign(slot, { kind: binding.kind, hint: binding.hint, wheel: binding.wheel });
          return;
        }
        const ordered = [...rotation.slice(cursor), ...rotation.slice(0, cursor)];
        let pick = ordered.find(cand => !taken.has(cand.id) && !used.has(cand.id));
        if (!pick) {
          used.clear();
          pick = ordered.find(cand => !taken.has(cand.id));
        }
        slot.kind = 'any';
        slot.wheel = pick.id;
        cursor = (rotation.indexOf(pick) + 1) % rotation.length;
        used.add(pick.id);
        taken.add(pick.id);
      });
      previous = slots;
      return sentence;
    });
  });
  const branch = scenes[3].at(-1);
  branch.branch = branch.parts.find(part => part.id).id;
  const director = wheels.find(w => w.title === '导演');
  director.options.forEach(option => {
    branch.targets[option.id] = scenes[4 + Math.floor(personalities.indexOf(option.label) / 4)][0].id;
  });
  scenes.slice(4).forEach(scene => { scene.at(-1).next = END; });
  const mbtiTints = ['#e3c9ee', '#cde5a8', '#bed9f6', '#f6e0a3'];
  for (const item of wheels) for (const option of item.options) {
    const at = personalities.indexOf(option.label);
    if (at >= 0) option.color = mbtiTints[Math.floor(at / 4)];
  }
  return project('fill', '不牵手，就逃命', 'fill',
    '录制第三天，港口的灯塔灭了。节目组说这一季只有一对嘉宾能牵手离开——他们没说是活着离开。', wheels, {
      template: scenes.flat().map(sentence => sentence.parts.map(part => part.id ? '（' + part.hint + '）' : part.text).join('')).join('\n'),
      sentences: scenes.flat(),
    });
}

function chain(wheels) {
  wheels.forEach((w, index) => w.options.forEach(option => { option.to = wheels[index + 1]?.id || END; }));
  return wheels;
}

const years = [
  ['魔法石与奇洛', '', '', '独自去禁林找线索 在走廊拦住马尔福 翘掉魔药课去图书馆 夜闯三楼走廊 跟踪深夜的斯内普 偷翻奖杯陈列柜 把飞天扫帚借出去 偷听办公室谈话', '活板门被打开 禁林传出脚步声 飞天扫帚突然失控 镜子映出陌生人 禁书区响起尖叫 有人留下棋子'],
  ['密室与蛇怪', '金妮·韦斯莱 科林·克里维 洛哈特 多比 卢修斯·马尔福', '奇洛', '用旧日记做实验 深夜去检查盥洗室 循着墙中声音走 把信交给陌生家养小精灵 独自跟进蜘蛛群 偷拿一瓶复方汤剂 拦住走廊里的级长 偷查历年的罚单', '墙面出现红字 摄影机只拍到影子 日记自行写下字迹 水管里传来声音 走廊被临时封锁 球场上有人突然坠落'],
  ['摄魂怪与时间转换器', '小天狼星·布莱克 卢平 巴克比克 摄魂怪', '洛哈特 奥利弗·伍德', '越过打人柳树根 在火车上打开车门 追进打烊的糖果店 独自练习守护神 借走无人认领的地图 把隐形衣借给同学 摸向陌生鹰马的羽翼 潜入禁林等待月升', '走廊温度骤降 地图出现重复名字 塔楼的钟慢了一刻 一只老鼠失踪 车窗外闪过黑影 禁林里传来狼嚎'],
  ['三强争霸赛', '维克多·克鲁姆 芙蓉·德拉库尔 疯眼汉穆迪 小巴蒂·克劳奇 小矮星彼得', '卢平', '把纸条投入火焰杯 借走勇士的金蛋 划船去黑湖深处 假扮观众溜进赛场 跟踪抄近路的裁判 深夜给火龙送食物 提前钻进比赛迷宫 在舞会上交换信件', '火焰杯吐出陌生名字 黑湖泛起一串泡沫 金蛋传出异响 迷宫入口换了位置 舞池突然停电 裁判临时修改规则'],
  ['乌姆里奇与邓布利多军', '乌姆里奇 扎卡赖斯·史密斯 韦斯莱夫人 金斯莱 卢娜·洛夫古德', '疯眼汉穆迪', '偷偷抄下训练名单 在宵禁后张贴告示 将假消息塞进门缝 替同学接受留堂 走进有求必应屋 追查加密硬币来源 把秘密教室借出去 在检查前藏好魔杖', '教育令一夜贴满墙 训练硬币突然发热 教室门从里面锁上 楼梯口出现调查队 礼堂里飞进烟花 校长办公室熄了灯'],
  ['混血王子', '斯拉格霍恩 凯蒂·贝尔 雷古勒斯·布莱克 比尔·韦斯莱', '乌姆里奇 芙蓉·德拉库尔', '照着课本边注施咒 偷换俱乐部邀请函 拆开无人认领的包裹 跟着脚印去天文塔 把记忆倒进冥想盆 闯进堆满杂物的房间 试用修了一半的柜子 趁人离席调换酒杯', '旧课本新增一行批注 城堡外传来急报 走廊里掉下一串项链 天文塔出现黑影 一段记忆突然断开 两只柜门同时响起'],
  ['霍格沃茨大战', '贝拉特里克斯 罗伊纳的冠冕 查理·韦斯莱', '斯拉格霍恩 凯蒂·贝尔', '逆着人流跑向塔楼 带低年级学生穿密道 把口令告诉陌生人 独自返回失火教室 去禁林送最后一封信 把一根魔杖留在门口 钻进旧教室找遗物 在礼堂门口争取时间', '盔甲在楼梯上列队 画像传来撤离信号 密道入口开始坍塌 礼堂响起停战口令 冠冕从货架上滑落 城墙外亮起陌生信号'],
];

function storyExample() {
  // 序章按时间顺序：家庭 → 天赋 → 性格 → 入学契机 → 魔杖 → 宠物 → 分院 → 初始关系。
  const prologue = [
    ['family', '家庭背景', 7, '家庭背景', '入学前：你的家庭与出身'],
    ['talent', '特技', 3, '特技', '入学前：偶然显露出来的天赋'],
    ['personality', '性格特点', 4, '性格特点', '入学前：身边人眼中的你'],
    ['entry', '入学契机', 5, '入学契机', '入学前：收到录取通知的那一刻'],
    ['wand', '魔杖', 1, '魔杖', '入学前的暑假，对角巷奥利凡德魔杖店：魔杖是入校之前挑选的'],
    ['pet', '宠物', 2, '宠物', '入学前的暑假，对角巷宠物店：宠物是入校之前领的'],
    ['house', '分院', 0, '学院', '九月一日抵达霍格沃茨，第一晚的分院仪式'],
    ['ally', '初始关系', 6, '关键人物', '这个人从入学起就是你的死对头，表面上针锋相对。你们之间还有一层更深的渊源，名字要等到毕业前才写进故事'],
  ];
  const wheels = prologue.map(([field, title, source, fieldLabel, intro]) => makeWheel(field, title, prologueOptions[source],
    { field, fieldLabel, stage: '序章', silent: true, intro }));
  const relation = wheels.find(w => w.title === '初始关系');
  // 关系盘只定下更深的渊源，正文里一律称「死对头」；此人会进入之后各学年的角色盘。
  relation.link = true;
  relation.alias = keyRelation;
  let roles = firstYearRoles;
  let stageNote = '序章';
  const yearWheels = [];
  const yearBlocks = [];
  years.forEach(([theme, added, removed, actions, events], index) => {
    roles = roles.filter(role => !removed.split(' ').includes(role)).concat(added ? added.split(' ') : []);
    const stage = '第' + '一二三四五六七'[index] + '学年';
    const config = { year: index + 1, stage, theme, silent: true };
    const prefix = 'year-' + config.year;
    const block = {
      role: makeWheel(prefix + '-role', stage + ' · ' + theme, roles,
        { ...config, part: '角色', shortLabel: true, summaryStage: stageNote }),
      action: makeWheel(prefix + '-action', '动作', actions, { ...config, part: '动作' }),
      interact: makeWheel(prefix + '-interact', '互动', interactions[index], { ...config, part: '互动' }),
      cause: makeWheel(prefix + '-cause', '事件起因', events, { ...config, part: '起因' }),
      count: makeWheel(prefix + '-count', '参与人数', ['2人', '3人', '4人'], { ...config, part: '人数', quiet: true }),
      result: makeWheel(prefix + '-result', '事件结果', '线索到手却欠下人情 计划得逞却暴露行踪 临时盟友要求交换筹码 找到了证据却被人盯上 错过约定却发现新线索 暂时脱身却丢了关键物',
        { ...config, part: '结果', silent: false, live: true }),
    };
    const cast = [...new Set(['你', ...(added ? added.split(' ') : []), ...roles.slice(0, 5)])].slice(0, 8);
    const blockWheels = [block.role, block.action, block.interact, block.cause, block.count];
    block.count.options.forEach((option, countIndex) => {
      const size = countIndex + 2;
      // 同一场事件里角色不重复；不同角色的动作可以重复。
      const group = prefix + '-party-' + size;
      let incoming = target => { option.to = target; };
      for (let seat = 1; seat <= size; seat++) {
        const character = makeWheel(prefix + '-c' + size + '-' + seat, '第' + seat + '位角色', cast,
          { ...config, part: '角色', quiet: true, shortLabel: true, group });
        const movement = makeWheel(prefix + '-c' + size + '-' + seat + '-act', '第' + seat + '个动作', actions,
          { ...config, part: '动作' });
        incoming(character.id);
        character.options.forEach(item => { item.to = movement.id; });
        incoming = target => { movement.options.forEach(item => { item.to = target; }); };
        blockWheels.push(character, movement);
      }
      incoming(block.result.id);
    });
    blockWheels.push(block.result);
    stageNote = stage;
    yearWheels.push(...blockWheels);
    yearBlocks.push(block);
  });
  const final = { stage: '终局', silent: true };
  // 关键人物的真名只对玩家保留到第七学年，主角自始至终认识此人。
  const reveal = makeWheel('ally-reveal', '关键人物真名', revealDefaults,
    { stage: '第七学年', field: 'truth', fieldLabel: '真实身份', reveal: true, identityReveal: true, live: true, link: true,
      intro: '毕业前，该把那个一路和你针锋相对的人连名带姓写进这七年里了' });
  const ending = [
    reveal,
    makeWheel('battle-role', '决战角色', '哈利·波特 赫敏·格兰杰 罗恩·韦斯莱 纳威·隆巴顿 斯内普 金斯莱 贝拉特里克斯',
      { ...final, part: '角色', shortLabel: true, summaryStage: stageNote }),
    makeWheel('battle-choice', '关键选择', '公开旧日秘密 护送最后一批学生 回头去找失散同伴 交出手中的证物 接下危险的托付 守住城堡最后一道门', final),
    makeWheel('battle-outcome', '结局', '未寄出的来信 一场迟来的重逢 一份没有署名的证词 一段被保存的记忆 一把交还的钥匙 一张空着的位置', { ...final, part: '结局', live: true }),
  ];
  // 转盘之间插入固定的短旁白，作为不可抽取的硬衔接。
  const yearIntros = {
    2: '新学年开学，楼梯又换了方向，关于密室的传闻在长桌上越传越真。',
    3: '第三学年，摄魂怪守在校门外，空气里总带着一股潮湿的冷意。',
    4: '第四学年，火焰杯的消息传遍城堡，三强争霸赛让所有人都躁动起来。',
    5: '第五学年，新的教育令贴满走廊，连说话都要先看看四周。',
    6: '第六学年，城堡里少了些人，天文塔的方向总在夜里亮着。',
    7: '最后的学年，霍格沃茨不再是避风港，城墙外传来军队集结的声音。',
  };
  // 给学年总结提供原作冲突与转折，用本局行动改写其走向。
  const stageBackgrounds = {
    '序章': '1991 年，伏地魔倒台已十年，魔法界表面平静；哈利即将入学，霍格沃茨照常开学。',
    '第一学年': '魔法石藏在活板门下，伏地魔借奇洛之手夺取。哈利等人追查禁区并闯过关卡，最终在厄里斯魔镜前阻止奇洛取得魔法石。',
    '第二学年': '旧日记里的里德尔操控金妮打开密室，蛇怪导致多名学生石化。哈利循线深入密室救人，用蛇怪的毒牙毁掉日记。',
    '第三学年': '小天狼星越狱后遭到摄魂怪追捕。尖叫棚屋的对峙揭露彼得才是背叛者，彼得逃走，时间转换器让小天狼星与巴克比克逃脱。',
    '第四学年': '有人操纵火焰杯，把哈利卷入三强争霸赛。迷宫奖杯是门钥匙，把哈利和塞德里克送到墓地，伏地魔借仪式复活。',
    '第五学年': '乌姆里奇压制学生，邓布利多军秘密训练。哈利被假幻象引到神秘事务司争夺预言球，交战中小天狼星身亡。',
    '第六学年': '邓布利多和哈利追索魂器，德拉科修好消失柜让食死徒进入城堡。天文塔的对峙以邓布利多身亡和斯内普出逃告终。',
    '第七学年': '魔法部沦陷，霍格沃茨被食死徒控制。哈利追索魂器，回到城堡寻找冠冕，抵抗者集结，争夺魂器的斗争汇入霍格沃茨决战。',
  };
  const narrations = [
    { id: 'note-sorting', stage: '序章', next: 'house',
      text: '九月一日，霍格沃茨礼堂。烛火在穹顶下浮动，你把分院帽扣到头上，听着它在耳边低声自语，长桌上的目光都落在你身上。' },
    { id: 'note-wand', stage: '序章', next: 'ally',
      text: '帽子喊出学院的名字，长桌边响起掌声。你坐下时握紧了手里那根魔杖，杖身还留着奥利凡德店里的温度。' },
    ...Object.entries(yearIntros).map(([year, text]) => ({
      id: 'note-year-' + year, stage: '第' + '一二三四五六七'[year - 1] + '学年',
      next: 'year-' + year + '-role', text,
    })),
    { id: 'note-battle', stage: '终局', next: 'battle-role',
      text: '前尘落定，城堡的钟声在夜里响起。你站进最后一战的队伍，手里仍是那根魔杖。' },
  ];
  const linkAll = (from, to) => from.options.forEach(option => { option.to = to; });
  yearBlocks.forEach((block, index) => {
    linkAll(block.role, block.action.id);
    linkAll(block.action, block.interact.id);
    linkAll(block.interact, block.cause.id);
    linkAll(block.cause, block.count.id);
    linkAll(block.result, index + 1 < yearBlocks.length ? 'note-year-' + (index + 2) : ending[0].id);
  });
  chain(ending);
  reveal.options.forEach(option => { option.to = 'note-battle'; });
  // 序章线性推进到初始关系；真名对玩家留到第七学年，主角一直认识此人。
  wheels.slice(0, 7).forEach((w, index) => { w.options.forEach(option => { option.to = wheels[index + 1].id; }); });
  wheels.find(w => w.id === 'pet').options.forEach(option => { option.to = 'note-sorting'; });
  wheels.find(w => w.id === 'house').options.forEach(option => { option.to = 'note-wand'; });
  relation.options.forEach(option => { option.to = yearBlocks[0].role.id; });
  return project('story', '同届七年', 'story',
    '霍格沃茨七年，你和哈利同年入学。关键人物固定称「死对头」，真身只对玩家保密到第七学年，主角一直认识此人，表面上与主角敌对，写法上不能出现主角不知道此人是谁；序章从入学前的家庭、天赋、魔杖和宠物写起，分院之后用初始关系盘定下与死对头的渊源，名字到毕业前才写出；各学年之间插入固定短旁白衔接；每年先转事件起因与参与人数，再逐个转出参与者的角色与动作，事件结果与最终结局由 AI 现场生成。',
    [...wheels, ...yearWheels, ...ending], {
      opening: '开学前的最后一个夏天，你还在麻瓜世界里。录取通知书、对角巷的魔杖和宠物都发生在入校之前。',
      narrations,
      stageBackgrounds,
      finalTone: '判词',
    });
}

function settingExample() {
  const stages = [
    ['出身', '年代 出生地 家庭'],
    ['童年', '体魄 智力 情商 魅力 运气 意志 胆识 童年际遇'],
    ['少年', '少年出路'], ['青年', '青年选择 转折一'], ['事业', '事业 婚恋'],
    ['中年', '中年变故 转折二'], ['晚年', '晚年境况 最后的执念'], ['终局', '结局 遗物'],
  ];
  const ordinaryOptions = lifeOptions.filter((_, index) => index !== 3);
  let optionSet = 0;
  const wheels = stages.flatMap(([stage, titles], index) => titles.split(' ').map((title, position) => {
    const attribute = stage === '童年' && position < 7;
    return makeWheel('life-' + title, title, attribute ? lifeOptions[3] : ordinaryOptions[optionSet++],
      { stage, fieldLabel: title, summaryStage: position === 0 ? stages[index - 1]?.[0] || '' : '' });
  }));
  for (const [title, branchTitle, labels] of lifeBranches) {
    const at = wheels.findIndex(w => w.title === title);
    wheels.splice(at + 1, 0, makeWheel('life-' + branchTitle, branchTitle, labels,
      { stage: wheels[at].stage, fieldLabel: branchTitle }));
  }
  return project('setting', '此生档案', 'setting', '从出生年代抽起，逐盘写下一个人的出身、际遇与选择。涉及人物或转折的转盘会追问「这个人是谁」，每过一个阶段，留下一句小结。',
    chain(wheels), { fieldUpdates: true });
}

export function examples() {
  return [fillExample(), storyExample(), settingExample()];
}

export function repairSchoolEventRoutes(project, template) {
  if (project?.id !== template.id || project.mode !== 'story' || !project.wheels.some(wheel => /^year-[1-7]-role$/.test(wheel.id))) return;
  const invalidRoute = Boolean(validate(project));
  const wheels = new Map(project.wheels.map(wheel => [wheel.id, wheel]));
  const templateWheels = new Map(template.wheels.map(wheel => [wheel.id, wheel]));
  const notes = new Map((project.narrations || []).map(note => [note.id, note.next]));
  const afterNotes = id => {
    const visited = new Set();
    while (notes.has(id) && !visited.has(id)) {
      visited.add(id);
      id = notes.get(id);
    }
    return id;
  };
  for (const original of template.wheels) {
    let wheel = wheels.get(original.id);
    if (!wheel) {
      if (!original.year) continue;
      wheel = structuredClone(original);
      project.wheels.push(wheel);
      wheels.set(wheel.id, wheel);
    }
    const eventStep = original.year && original.part !== '结果';
    if (!eventStep && !invalidRoute) continue;
    const participantCount = original.year && original.part === '人数';
    if (participantCount) {
      if (wheel.options.length !== original.options.length) wheel.options = structuredClone(original.options);
      const unused = new Set(wheel.options);
      const ordered = original.options.map(candidate => {
        const match = [...unused].find(option => option.id === candidate.id || option.label.trim() === candidate.label);
        unused.delete(match);
        return match;
      });
      wheel.options = ordered.map(option => {
        if (option) return option;
        const fallback = unused.values().next().value;
        unused.delete(fallback);
        return fallback;
      });
    }
    const targets = new Map(original.options.map(option => [option.id, option.to]));
    const uniform = new Set(targets.values()).size === 1;
    for (const [index, option] of wheel.options.entries()) {
      const expected = participantCount ? original.options[index].to : uniform ? original.options[0].to : targets.get(option.id) ||
        original.options.find(candidate => candidate.label === option.label.trim())?.to;
      if (participantCount) option.label = original.options[index].label;
      const destinationExists = wheels.has(expected) || templateWheels.get(expected)?.year || notes.has(expected);
      if (expected && (eventStep || option.to === END && destinationExists) && afterNotes(option.to) !== afterNotes(expected)) {
        option.to = expected;
      }
    }
  }
  return { wheels, afterNotes };
}
