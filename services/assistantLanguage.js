/**
 * EN / Tamil (ta) helpers for RIO AI + Voice Assistant.
 * Detect Tamil script, bridge Tamil keywords for intent matching, localize replies.
 */

const TAMIL_SCRIPT = /[\u0B80-\u0BFF]/;

/** Common spoken/typed Tamil phrases → English tokens for rule intents (order matters). */
const TA_TO_EN_KEYWORDS = [
  // Longer / specific first so "ரீஸ்டாக்" is not split by "ஸ்டாக்"
  [/ரீ[\s-]*ஸ்டாக்|ரீஸ்டாக்|மீண்டும்\s*வாங்கு|ரீ[\s-]*ஆர்டர்|ரீஆர்டர்/gi, ' restock '],
  [/உதிரி\s*பாகங்\w*|ஸ்பேர்\s*பார்ட்\w*|ஸ்பேர்கள்|ஸ்பேர்/gi, ' spare '],
  [/பராமரிப்பு\w*|பராமரிப\w*|மெயின்டனன்ஸ்|மெயின்டனன்ஸ்/gi, ' maintenance '],
  [/அண்டர்\s*மெயின்டனன்ஸ்|பராமரிப்பில்/gi, ' under maintenance '],
  [/பழுது|பிரேக்டவுன்\w*|சேதம்/gi, ' breakdown '],
  [/கையிருப்பு|இருப்பு|குவியல்/gi, ' stock '],
  [/குறைந்தபட்ச|மினிமம்/gi, ' minimum '],
  [/குறைவு|குறைவாக|குறைஞ்சு|குறைஞ்ச|லெஸ்\s*தன்|கீழ்/gi, ' less than '],
  [/அறிக்கை|ரிப்போர்ட்/gi, ' report '],
  [/இயங்கு\w*|ஓடுகிற\w*|ஓடுது|ரன்னிங்|இயக்கத்தில்/gi, ' running '],
  [/இயந்திர\w*|மெஷீன்\w*|மெஷின்\w*/gi, ' machines '],
  [/உற்பத்தி\w*|ப்ரொடக்ஷன்\w*|ப்ரொடக்ஷன்/gi, ' production '],
  [/குறைந்த\s*உற்பத்தி|லோ\s*ப்ரொடக்ஷன்|குறைவான\s*உற்பத்தி/gi, ' low production '],
  [/நேற்று/gi, ' yesterday '],
  [/இன்று/gi, ' today '],
  [/இலக்கு|டார்கெட்/gi, ' target '],
  [/எல்லாம்|எல்லா|அனைத்து/gi, ' all '],
  [/எந்த|எவை|என்ன/gi, ' which '],
  [/கவனம்|அட்டென்ஷன்/gi, ' attention '],
  [/தேவை\w*/gi, ' need '],
  [/ஏன்|காரணம்|எதனால்/gi, ' why '],
  [/கடைசி|லாஸ்ட்|முந்தைய/gi, ' last '],
  [/நிலைமை|நிலை|ஸ்டேட்டஸ்/gi, ' status '],
  [/உருவாக்கு\w*|கிரியேட்|எழுப்பு|பதிவு/gi, ' create '],
  [/உதவி|ஹெல்ப்/gi, ' help '],
  [/மேப்பிங்|மேப்\s*செய்|இணைக்கப்பட்ட|இணைப்பு|வரைபடம்/gi, ' mapped '],
  [/அசெட்\s*டைப்|அசெட்\w*|ஆஸெட்/gi, ' asset '],
  [/ஒதுக்கப்படாத|அனாசைன்ட்|அசைன்\s*செய்யப்படாத/gi, ' unassigned '],
  [/ஒதுக்கப்பட்ட|அசைன்ட்|அசைன்\s*செய்யப்பட்ட/gi, ' assigned '],
  [/ஒதுக்கு\w*|அசைன்\s*செய்/gi, ' assign '],
  [/கிளை|பிராஞ்ச்/gi, ' branch '],
  [/துறை|டெபார்ட்மென்ட்/gi, ' department '],
  [/நிறுவனம்|ஆர்கனைசேஷன்|ஆர்க்/gi, ' organisation '],
  [/மொத்தம்|மொத்த/gi, ' total '],
  [/பட்டியல்|லிஸ்ட்/gi, ' list '],
  [/டிகமிஷன்|டீகமிஷன்|ஸ்கிராப்|நீக்கப்பட்ட/gi, ' decommissioned '],
  [/பணியாளர்|எம்ப்ளாயி/gi, ' employee '],
  [/திற\w*|ஓபன்|காட்டு/gi, ' open '],
  [/எங்கே|எங்க/gi, ' where '],
  [/எத்தனை|எவ்வளவு/gi, ' how many '],
  [/எண்ணிக்கை|கவுண்ட்/gi, ' count '],
  [/தொடங்கப்பட்ட|இனிசியேட்/gi, ' initiated '],
  [/ஆக்ஷன்\s*பென்டிங்|நடவடிக்கை\s*நிலுவை/gi, ' action pending '],
  [/முடிந்தது|நிறைவு|கம்ப்ளீட்/gi, ' completed '],
  [/ஆம்|சரி|கன்பர்ம்/gi, ' confirm '],
  [/ரத்து|கேன்சல்|வேண்டாம்/gi, ' cancel '],
];

const SUGGESTIONS_TA = {
  'Which spares need restock?': 'எந்த உதிரி பாகங்கள் ரீஸ்டாக் வேண்டும்?',
  'Are all production machines running?': 'உற்பத்தியில் எல்லா இயந்திரங்களும் இயங்குகின்றனவா?',
  'Spare parts less than 20': '20க்கு குறைவான உதிரி பாகங்கள்',
  'What needs my attention?': 'எனக்கு என்ன கவனம் தேவை?',
  'Count of maintenance Initiated': 'தொடங்கப்பட்ட பராமரிப்பு எண்ணிக்கை',
  'Count of maintenance Action Pending': 'ஆக்ஷன் பென்டிங் பராமரிப்பு எண்ணிக்கை',
  'Count of maintenance Completed': 'முடிந்த பராமரிப்பு எண்ணிக்கை',
  'List maintenance done yesterday': 'நேற்று முடிந்த பராமரிப்பை பட்டியலிடு',
  'How many maintenance completed today': 'இன்று எத்தனை பராமரிப்பு முடிந்தது',
  'List maintenance done on 19/12/2026': '19/12/2026 அன்று முடிந்த பராமரிப்பை பட்டியலிடு',
  'Ask Furnace last maintenance': 'ஃபர்னேஸ் கடைசி பராமரிப்பு எப்போது?',
  'I need spare part consumption report': 'ஸ்பேர் பார்ட் கன்சம்ப்ஷன் அறிக்கை வேண்டும்',
  'I need breakdown history': 'பிரேக்டவுன் வரலாறு வேண்டும்',
  'Help': 'உதவி',
  'Confirm create': 'உருவாக்கத்தை உறுதிப்படுத்து',
  'Cancel': 'ரத்து செய்',
  'Ask Furnace status': 'ஃபர்னேஸ் நிலை என்ன?',
  'Where is asset health?': 'அசெட் ஹெல்த் எங்கே?',
  'Where is demand forecast?': 'டிமாண்ட் ஃபோர்காஸ்ட் எங்கே?',
  'Where is spare part approval?': 'ஸ்பேர் பார்ட் அனுமதி எங்கே?',
  'Create maintenance for Furnace ASS084': 'ஃபர்னேஸ் ASS084க்கு பராமரிப்பு உருவாக்கு',
  'Total assets by organisation, branch and department': 'நிறுவனம், கிளை, துறை வாரியாக மொத்த அசெட்கள்',
  'List unassigned assets': 'ஒதுக்கப்படாத அசெட்களை பட்டியலிடு',
  'List assigned assets': 'ஒதுக்கப்பட்ட அசெட்களை பட்டியலிடு',
  'How many assets has Gokul Raj been assigned?': 'கோகுல் ராஜுக்கு எத்தனை அசெட் ஒதுக்கப்பட்டுள்ளது?',
  'How many decommissioned assets?': 'டிகமிஷன் அசெட்கள் எத்தனை?',
  'What are the decommissioned assets?': 'டிகமிஷன் அசெட்கள் எவை?',
  'Assign an asset to a department': 'ஒரு அசெட்டை துறைக்கு ஒதுக்கு',
  'Assign an asset to an employee': 'ஒரு அசெட்டை பணியாளருக்கு ஒதுக்கு',
  'Select branch': 'கிளையைத் தேர்ந்தெடு',
  'Select department': 'துறையைத் தேர்ந்தெடு',
};

function hasTamilScript(text) {
  return TAMIL_SCRIPT.test(String(text || ''));
}

function detectLang(message, preferred) {
  const pref = String(preferred || '')
    .trim()
    .toLowerCase();
  if (pref === 'ta' || pref === 'tamil' || pref === 'ta-in') return 'ta';
  if (pref === 'en' || pref === 'english' || pref === 'en-in') return 'en';
  return hasTamilScript(message) ? 'ta' : 'en';
}

/**
 * Keep original message for display; return English-bridged text for intent rules.
 */
function bridgeForIntent(message) {
  let t = String(message || '');
  if (!hasTamilScript(t) && !/ta|tamil/i.test(t)) {
    // Still normalize common Tamil-digit patterns if mixed
  }
  if (!hasTamilScript(t)) return t;
  let bridged = ` ${t} `;
  // "20க்கு குறைவு" / "20 க்கு கீழ்"
  bridged = bridged.replace(/(\d+)\s*க்கு\s*(குறை\w*|கீழ்|லெஸ்)?/gi, ' less than $1 ');
  bridged = bridged.replace(/(\d+)\s*க்கும்\s*குறை\w*/gi, ' less than $1 ');
  for (const [re, en] of TA_TO_EN_KEYWORDS) {
    try {
      bridged = bridged.replace(re, en);
    } catch (_) {
      /* ignore bad regex on older engines */
    }
  }
  // Digits stay; append original for ASS codes already in Latin
  return `${bridged} ${t}`;
}

function localizeSuggestion(text, lang) {
  if (lang !== 'ta') return text;
  return SUGGESTIONS_TA[text] || text;
}

function localizeSuggestions(list, lang) {
  return (list || []).map((s) => localizeSuggestion(s, lang));
}

function localizeLinkLabel(label, lang) {
  if (lang !== 'ta' || !label) return label;
  const map = {
    'Open restock alerts': 'ரீஸ்டாக் எச்சரிக்கைகளை திற',
    'Purchase requirement': 'கொள்முதல் தேவை',
    'Machine Availability': 'இயந்திர கிடைக்கும் தன்மை',
    'Production Dashboard': 'உற்பத்தி டாஷ்போர்டு',
    'Production Lines': 'உற்பத்தி வரிசைகள்',
    'Spare approvals': 'ஸ்பேர் அனுமதிகள்',
    'Report breakdown': 'பிரேக்டவுன் பதிவு',
    'Work orders': 'வொர்க் ஆர்டர்கள்',
    'Maintenance Approval': 'பராமரிப்பு அனுமதி',
    'Restock alerts': 'ரீஸ்டாக் எச்சரிக்கைகள்',
    Dashboard: 'டாஷ்போர்டு',
    Assets: 'அசெட்கள்',
    'Asset Assignment': 'அசெட் ஒதுக்கீடு',
  };
  if (map[label]) return map[label];
  if (/^Open\s+/i.test(label)) return label.replace(/^Open\s+/i, 'திற: ');
  return label;
}

function localizeLinks(links, lang) {
  if (lang !== 'ta') return links;
  return (links || []).map((l) => ({
    ...l,
    label: localizeLinkLabel(l.label, lang),
  }));
}

/** Intent-aware Tamil reply templates (facts stay numeric / IDs). */
function buildTamilReply(intent, englishReply, facts = {}) {
  const en = String(englishReply || '');

  if (intent === 'employee_assignment') {
    const emp = facts.employee || {};
    const name = emp.name || 'பணியாளர்';
    const lines = [`**${name}** (${emp.employee_id || emp.emp_int_id || ''})`];
    if (emp.branch_name) lines.push(`சொந்த கிளை: **${emp.branch_name}**`);
    if (emp.dept_name) lines.push(`சொந்த துறை: **${emp.dept_name}**`);
    if (facts.facets?.branches) {
      lines.push('', `**இணைக்கப்பட்ட கிளைகள்:** **${facts.branch_count ?? 0}**`);
      (facts.branches || []).forEach((b, i) => {
        lines.push(`${i + 1}. **${b.branch_name}** — **${b.asset_count}**`);
      });
    }
    if (facts.facets?.assets) {
      lines.push('', `**ஒதுக்கப்பட்ட அசெட்கள்:** **${facts.asset_count ?? 0}**`);
      (facts.assets || []).slice(0, 15).forEach((a, i) => {
        lines.push(`${i + 1}. **${a.asset_id}** — ${a.asset_name}`);
      });
    }
    if (facts.facets?.departments) {
      lines.push('', `**இணைக்கப்பட்ட துறைகள்:** **${facts.department_count ?? 0}**`);
      (facts.departments || []).forEach((d, i) => {
        lines.push(`${i + 1}. **${d.dept_name}** — **${d.asset_count}**`);
      });
    }
    return lines.join('\n');
  }

  if (intent === 'emp_assign') {
    if (facts?.ended || /already ended/i.test(en)) {
      return 'இந்தப் பணியாளர் ஒதுக்கீடு ஏற்கனவே முடிந்துவிட்டது.';
    }
    if (/cancelled/i.test(en) || /^Thanks for the /i.test(en)) {
      const dept = facts?.dept_name;
      return dept
        ? `நன்றி. **${dept}** பணியாளர் ஒதுக்கீடு.`
        : 'நன்றி. பணியாளர் ஒதுக்கீடு.';
    }
    const f = facts || {};
    if (f.unassigned_now) {
      return `**${f.unassigned_now.asset_id}** — ${f.unassigned_now.asset_name || ''} ஐ **${f.unassigned_now.employee_name}** இடமிருந்து விடுவித்துள்ளேன். வேறு பணியாளரைத் தேர்ந்தெடுத்து ஒதுக்கலாம்.`;
    }
    if (f.assigned_now) {
      return `**${f.assigned_now.asset_id}** — ${f.assigned_now.asset_name || ''} ஐ **${f.employee?.name || ''}**க்கு ஒதுக்கியுள்ளேன்.`;
    }
    if (f.step === 'branch') {
      return '**பணியாளர் ஒதுக்கீடு**\nஒரு **கிளையை** தேர்ந்தெடுக்கவும். பிறகு துறை, பணியாளர், ஒதுக்கப்பட்ட அசெட் பட்டியல், Unassign மற்றும் Assign பொத்தான்கள் வரும்.';
    }
    if (f.step === 'department') {
      return `கிளை: **${f.branch?.name || ''}**\nஒரு **துறையை** தேர்ந்தெடுக்கவும்.`;
    }
    if (f.step === 'employee') {
      return `துறை: **${f.department?.name || ''}**\nஒரு **பணியாளரை** தேர்ந்தெடுக்கவும்.`;
    }
    if (f.step === 'manage') {
      return `**${f.employee?.name || ''}**\nஒதுக்கப்பட்ட அசெட்கள்: **${f.assigned_count ?? 0}**\nஒதுக்கக்கூடியவை: **${f.free_count ?? 0}**\nUnassign அல்லது Assign பொத்தானை அழுத்துங்கள்.`;
    }
    return localizeAssetAskReply(en);
  }

  if (intent === 'dept_assign') {
    if (facts?.ended || /already ended/i.test(en)) {
      return 'இந்தத் துறை ஒதுக்கீடு ஏற்கனவே முடிந்துவிட்டது.';
    }
    if (/cancelled/i.test(en) || /^Thanks for the /i.test(en)) {
      const dept = facts?.dept_name;
      return dept
        ? `நன்றி. **${dept}** துறை ஒதுக்கீடு.`
        : 'நன்றி. துறை ஒதுக்கீடு.';
    }
    const factsSafe = facts || {};
    if (factsSafe.assigned) {
      const a = factsSafe.assigned;
      const lines = [
        `**${a.asset_id}** — ${a.asset_name || ''} ஐ **${a.dept_name}** (${a.branch_name}) துறைக்கு ஒதுக்கியுள்ளேன்.`,
      ];
      if (factsSafe.step === 'asset') {
        lines.push('', 'மேலும் ஒதுக்க **Assign** பொத்தானை அழுத்துங்கள்.');
      }
      return lines.join('\n');
    }
    if (factsSafe.step === 'branch') {
      return '**துறை ஒதுக்கீடு**\nஒரு **கிளையை** தேர்ந்தெடுக்கவும். பிறகு அந்த கிளையின் துறைகளும் Assign பொத்தான்களும் தோன்றும்.';
    }
    if (factsSafe.step === 'department') {
      const branch = factsSafe.branch?.name || '';
      return `கிளை: **${branch}**\nஒரு **துறையை** தேர்ந்தெடுக்கவும்.`;
    }
    if (factsSafe.step === 'asset') {
      const dept = factsSafe.department?.name || '';
      const branch = factsSafe.branch_name || '';
      if (!factsSafe.asset_count) {
        return `துறை: **${dept}** (${branch})\nஇந்த கிளையில் ஒதுக்கக்கூடிய அசெட்கள் இல்லை.`;
      }
      return `துறை: **${dept}** · கிளை: **${branch}**\nஇந்த துறைக்கு ஒதுக்க **Assign** பொத்தானை அழுத்துங்கள்.`;
    }
    return localizeAssetAskReply(en);
  }

  if (intent === 'decommissioned_assets') {
    const rows = facts.rows || [];
    const count = facts.count ?? rows.length;
    if (!count) return 'டிகமிஷன் அசெட்கள் **0**.';
    const lines = [`**டிகமிஷன் அசெட்கள்:** **${count}**`, ''];
    rows.forEach((a, i) => {
      lines.push(
        `${i + 1}. **${a.asset_id}** — ${a.asset_name}` +
          (a.current_status ? ` · ${a.current_status}` : ''),
      );
    });
    return lines.join('\n');
  }

  if (intent === 'asset_dashboard') {
    const total = facts.total != null ? facts.total : '—';
    const org = facts.org_name || facts.org_id || '';
    if (facts.type_hint || facts.facets?.type_hint) {
      const hint = facts.type_hint || facts.facets.type_hint;
      const lines = [
        `**${hint} அசெட்கள்:** **${total}**`,
        `ஒதுக்கப்பட்டவை **${facts.assigned_count ?? 0}** · ஒதுக்கப்படாதவை **${facts.unassigned_count ?? 0}**`,
      ];
      (facts.type_breakdown || []).forEach((r, i) => {
        if (i === 0) lines.push('', '**வகை வாரியாக:**');
        lines.push(`${i + 1}. **${r.name}** — **${r.count}**`);
      });
      (facts.type_assets || []).slice(0, 15).forEach((a, i) => {
        if (i === 0) lines.push('', '**அசெட்கள்:**');
        lines.push(`${i + 1}. **${a.asset_id}** — ${a.asset_name}`);
      });
      return lines.join('\n');
    }
    const lines = [
      `**நிறுவனம் (${org}):** மொத்த அசெட்கள் **${total}**`,
      `ஒதுக்கப்பட்டவை **${facts.assigned_count ?? 0}** · ஒதுக்கப்படாதவை **${facts.unassigned_count ?? 0}**`,
    ];
    if ((facts.by_branch || []).length) {
      lines.push('', '**கிளை வாரியாக:**');
      facts.by_branch.forEach((r, i) => {
        lines.push(`${i + 1}. **${r.name}** — **${r.count}**`);
      });
    }
    if ((facts.by_dept || []).length) {
      lines.push('', '**துறை வாரியாக:**');
      facts.by_dept.forEach((r, i) => {
        lines.push(`${i + 1}. **${r.name}** — **${r.count}**`);
      });
    }
    if (facts.facets?.assigned) {
      lines.push('', `**ஒதுக்கப்பட்ட அசெட்கள்:** **${facts.assigned_count ?? 0}**`);
      (facts.assigned_list || []).slice(0, 15).forEach((a, i) => {
        lines.push(`${i + 1}. **${a.asset_id}** — ${a.asset_name}`);
      });
    }
    if (facts.facets?.unassigned) {
      lines.push('', `**ஒதுக்கப்படாத அசெட்கள்:** **${facts.unassigned_count ?? 0}**`);
      (facts.unassigned_list || []).slice(0, 15).forEach((a, i) => {
        lines.push(`${i + 1}. **${a.asset_id}** — ${a.asset_name}`);
      });
    }
    return lines.join('\n');
  }

  if (intent === 'spare_stock') {
    const parts = facts.parts || [];
    const thr = facts.threshold != null ? facts.threshold : 20;
    const op = facts.op === 'lte' ? '≤' : facts.op === 'gt' ? '>' : facts.op === 'gte' ? '≥' : '<';
    if (!parts.length && /No spare parts found/i.test(en)) {
      return `கையிருப்பு ${op} ${thr} உள்ள உதிரி பாகங்கள் எதுவும் இல்லை.`;
    }
    const lines = [`கையிருப்பு ${op} ${thr} உள்ள உதிரி பாகங்கள் (${parts.length || 'சில'} காட்டப்பட்டுள்ளன):`, ''];
    const listed = parts.length
      ? parts
      : [];
    if (listed.length) {
      listed.slice(0, 15).forEach((p, i) => {
        lines.push(
          `${i + 1}. **${p.part_code}** — ${p.description}: **${p.on_hand}** ${p.uom || ''}`.trim(),
        );
      });
      return lines.join('\n');
    }
    // Fallback: keep structure from English but preface in Tamil
    return `உதிரி பாகங்கள் கையிருப்பு விவரம்:\n${en}`;
  }

  if (intent === 'production_maintenance') {
    const rows = facts.rows || [];
    const total = facts.total_machines || 0;
    if (!total) {
      return 'உற்பத்தி வரிசை இயந்திரங்கள் அமைக்கப்படவில்லை. Production → Lines இல் சேர்க்கவும்.';
    }
    if (!rows.length) {
      return `இப்போது **${total}** உற்பத்தி இயந்திரங்களிலும் திறந்த டவுன்டைம் / CBM எச்சரிக்கை இல்லை.`;
    }
    const lines = [
      `இப்போது **${facts.count ?? rows.length}** / **${total}** உற்பத்தி இயந்திரம் பராமரிப்பில்:`,
      '',
    ];
    rows.slice(0, 15).forEach((m, i) => {
      lines.push(
        `${i + 1}. **${m.asset_id}** — ${m.asset_name}: ${(m.reasons || []).join('; ')}`,
      );
    });
    return lines.join('\n');
  }

  if (intent === 'low_production') {
    const rows = facts.low_rows || [];
    const day = facts.label || facts.date || 'நேற்று';
    if (!rows.length) {
      return `**${day}** க்கான உற்பத்தி தரவு இல்லை. Production → Data Entry இல் பதிவு செய்து மீண்டும் கேளுங்கள்.`;
    }
    const lines = [
      facts.fallback
        ? `கேட்ட நாளில் தரவு இல்லை — கிடைக்கும் நாள் **${facts.date}** காட்டப்படுகிறது.`
        : null,
      `**${day}** குறைந்த உற்பத்தி (இலக்கிற்கு கீழ்):`,
      '',
    ].filter(Boolean);
    rows.slice(0, 10).forEach((r, i) => {
      lines.push(
        `${i + 1}. **${r.asset_id}** — ${r.asset_name}: உண்மை **${r.actual_prod}** / இலக்கு **${r.target_prod}**` +
          (r.achievement_pct != null ? ` (${r.achievement_pct}%)` : ''),
      );
    });
    if (facts.worst) {
      lines.push(
        '',
        `குறைந்தது: **${facts.worst.asset_name}** (${facts.worst.asset_id}) — **${facts.worst.achievement_pct ?? 'n/a'}%**.`,
      );
    }
    return lines.join('\n');
  }

  if (intent === 'spare_asset_map') {
    const maps = facts.mappings || [];
    const assets = facts.assets || [];
    if (!maps.length) {
      return `இந்த உதிரி பாகத்திற்கு Asset Type Mapping இல்லை. Spare Part Category → Asset Type Mapping-ஐ சரிபார்க்கவும்.`;
    }
    if (facts.direction === 'spare_to_asset') {
      const spareName = maps[0].spare_name;
      const partCode = maps[0].part_code;
      const types = [...new Set(maps.map((m) => `${m.asset_type_name} (${m.asset_type_id})`))];
      const lines = [
        `**${spareName}** (${partCode}) இந்த அசெட் வகை(களு)டன் இணைக்கப்பட்டுள்ளது:`,
        ...types.map((t, i) => `${i + 1}. **${t}**`),
      ];
      if (assets.length) {
        lines.push('', 'அந்த வகையின் அசெட்கள்:');
        assets.slice(0, 12).forEach((a, i) => {
          lines.push(
            `${i + 1}. **${a.asset_id}** — ${a.asset_name}` +
              (a.serial_number ? ` · ${a.serial_number}` : ''),
          );
        });
      }
      return lines.join('\n');
    }
    const lines = [
      `**${maps[0].asset_type_name}** உடன் இணைக்கப்பட்ட உதிரி பாகங்கள்:`,
      '',
    ];
    maps.forEach((m, i) => lines.push(`${i + 1}. **${m.part_code}** — ${m.spare_name}`));
    return lines.join('\n');
  }

  if (intent === 'spare_restock') {
    if (/No restock intimations/i.test(en)) {
      return 'இப்போது ரீஸ்டாக் எச்சரிக்கைகள் இல்லை. ஃபாஸ்ட் மூவிங் பாகங்கள் மினிமம் / ரீஆர்டர் அளவுக்கு மேல் உள்ளன.';
    }
    const s = facts.summary || {};
    const parts = facts.parts || [];
    const lines = [
      `**${s.total ?? parts.length}** உதிரி பாகங்களுக்கு ரீஸ்டாக் தேவை` +
        ` (**${s.critical ?? 0}** முக்கியம் · **${s.warn ?? 0}** எச்சரிக்கை` +
        (s.fast ? ` · **${s.fast}** அடிக்கடி பயன்படும்` : '') +
        '):',
      '',
    ];
    parts.slice(0, 12).forEach((r, i) => {
      lines.push(
        `${i + 1}. **${r.part_code}** — ${r.description}: கையிருப்பு **${r.on_hand}**` +
          (r.minimum_stock != null ? `, மினிமம் ${r.minimum_stock}` : '') +
          (r.re_order_level != null ? `, ரீஆர்டர் ${r.re_order_level}` : '') +
          ` · ${r.severity === 'critical' ? 'முக்கியம்' : 'எச்சரிக்கை'}` +
          (r.suggested_qty ? ` · பரிந்துரை +${r.suggested_qty}` : '') +
          (r.reason ? ` — ${r.reason}` : ''),
      );
    });
    if (parts.length > 12) lines.push(`…மேலும் ${parts.length - 12}.`);
    return lines.length > 2 ? lines.join('\n') : `ரீஸ்டாக் எச்சரிக்கைகள்:\n${en}`;
  }

  if (intent === 'production_running') {
    const total = facts.total;
    const running = facts.running;
    const down = facts.down;
    const downList = facts.down_list || [];
    if (!total) {
      return 'உற்பத்தி வரிசையில் இயந்திரங்கள் அமைக்கப்படவில்லை. Production → Lines இல் சேர்க்கவும், அல்லது ஒரு அசெட்டைப் பற்றி கேளுங்கள்.';
    }
    if (down === 0) {
      return `ஆம் — தற்போது எல்லா **${total}** உற்பத்தி இயந்திரங்களும் இயங்குவதாகத் தெரிகிறது.`;
    }
    const lines = [
      `இல்லை — **${total}** இல் **${running}** இயங்குகின்றன; **${down}** இயங்கவில்லை.`,
      '',
      'இயங்காதவை:',
    ];
    downList.slice(0, 10).forEach((m, i) => {
      const why = (m.reasons || []).join('; ') || 'சிக்கல் பதிவு உள்ளது';
      lines.push(`${i + 1}. **${m.asset_id}** — ${m.asset_name}: ${why}`);
    });
    return lines.join('\n');
  }

  if (intent === 'ops_summary') {
    const s = facts || {};
    return [
      'உங்கள் டெனன்ட்டில் கவனம் தேவைப்பட்டவை:',
      `• திறந்த பிரேக்டவுன்கள்: **${s.open_breakdowns ?? '—'}**`,
      `• திறந்த / நடப்பில் உள்ள பராமரிப்பு: **${s.open_maintenance ?? '—'}**`,
      `• நிலுவை ஸ்பேர் அனுமதிகள்: **${s.pending_spare_approvals ?? '—'}**`,
      `• ஸ்பேர் ரீஸ்டாக் எச்சரிக்கைகள்: **${s.restock_alerts_open ?? '—'}**` +
        (s.restock_alerts_critical ? ` (${s.restock_alerts_critical} முக்கியம்)` : ''),
      `• கையிருப்பு யூனிட்கள்: **${s.on_hand_units ?? '—'}**`,
      `• வழங்கியவை (கடந்த 30 நாட்கள்): **${s.issued_last_30_days ?? '—'}**`,
    ].join('\n');
  }

  if (intent === 'maintenance_status_count') {
    const labels = {
      IN: 'தொடங்கப்பட்டவை',
      AP: 'ஆக்ஷன் பென்டிங்',
      IP: 'நடப்பில்',
      CO: 'முடிந்தவை',
      CA: 'ரத்து',
    };
    const focus = facts?.focus || ['IN', 'AP', 'CO'];
    const counts = facts?.counts || {};
    if (focus.length === 1) {
      const code = focus[0];
      return `**${labels[code] || code}** பராமரிப்பு: **${counts[code] ?? 0}**`;
    }
    const lines = ['பராமரிப்பு பட்டியல் நிலை எண்ணிக்கை:', ''];
    focus.forEach((code) => {
      lines.push(`• **${labels[code] || code}**: **${counts[code] ?? 0}**`);
    });
    return lines.join('\n');
  }

  if (intent === 'maintenance_done_list') {
    const day = facts?.day || {};
    const dayLabel =
      day.label && day.date && day.label !== day.date
        ? `${day.label} (${day.date})`
        : day.date || day.label || '';
    const rows = facts?.rows || [];
    const count = facts?.count ?? rows.length;
    if (!count) {
      return `**${dayLabel}** அன்று முடிந்த பராமரிப்பு இல்லை.`;
    }
    const lines = [`**${dayLabel}** அன்று **${count}** பராமரிப்பு முடிந்துள்ளது:`, ''];
    rows.slice(0, 20).forEach((row, i) => {
      const type = row.maintenance_type_name || 'பராமரிப்பு';
      lines.push(`${i + 1}. **${row.ams_id}** — ${row.asset_id} · ${row.asset_name} · ${type}`);
    });
    if (rows.length > 20) lines.push(`…மேலும் ${rows.length - 20}.`);
    return lines.join('\n');
  }

  if (intent === 'ack') {
    if (/Bye|goodbye/i.test(en)) {
      return 'வணக்கம் — மீண்டும் தேவைப்பட்டால் RIO இங்கே இருக்கும்.';
    }
    if (/welcome/i.test(en)) {
      return 'வரவேற்கிறேன்! அடுத்து என்ன பார்க்க விரும்புகிறீர்கள்?';
    }
    return (
      'சரி ✅ அடுத்து என்ன செய்யலாம்?\n' +
      '• கீழே உள்ள பரிந்துரையைத் தேர்ந்தெடுக்கவும், அல்லது\n' +
      '• தரவு கேள்வி / திரை / அசெட் பற்றி கேளுங்கள்'
    );
  }

  if (intent === 'help') {
    return [
      'வணக்கம் — நான் **RIO AI**. தட்டச்சு செய்யுங்கள் அல்லது **மைக்** அழுத்துங்கள்.',
      'எந்த மாடியூல் / அறிக்கை வேண்டுமானாலும் கேளுங்கள், ஒரு அசெட்டைப் பற்றி கேளுங்கள், பராமரிப்பு உருவாக்குங்கள், அல்லது கவனம் தேவைப்பட்டதைப் பாருங்கள்.',
      '',
      'மொழி: தமிழில் பேசினால் / தமிழ் தேர்வு செய்தால் பதிலும் தமிழில் வரும்.',
    ].join('\n');
  }

  if (intent === 'cancel_cm') {
    return 'ரத்து செய்யப்பட்டது. பராமரிப்பு உருவாக்கப்படவில்லை.';
  }

  if (intent === 'navigate') {
    return en
      .replace(/Use the link below to open it\./i, 'திறக்க கீழே உள்ள இணைப்பைப் பயன்படுத்தவும்.')
      .replace(/Also related:/i, 'தொடர்புடையவை:');
  }

  if (intent === 'ask_asset') {
    return localizeAssetAskReply(en);
  }

  if (intent === 'create_cm') {
    return en
      .replace(/Confirm create/gi, 'உருவாக்கத்தை உறுதிப்படுத்து')
      .replace(/Cancel/gi, 'ரத்து')
      .replace(/corrective maintenance/gi, 'சரிசெய்தல் பராமரிப்பு')
      .replace(/Last maintenance reason was:/gi, 'கடைசி பராமரிப்பு காரணம்:')
      .replace(/Nothing to confirm/gi, 'உறுதிப்படுத்த எதுவும் இல்லை')
      .replace(/Cancelled/gi, 'ரத்து செய்யப்பட்டது')
      .replace(/What is the reason for the breakdown on/gi, 'இந்த அசெட்டின் பழுதுக்கான காரணம் என்ன:')
      .replace(/Type the reason, or choose a reason code below\./gi, 'காரணத்தை தட்டச்சு செய்யுங்கள், அல்லது கீழே உள்ள காரணக் குறியீட்டைத் தேர்ந்தெடுக்கவும்.')
      .replace(/Choose a reason code, or tap \*\*Type here\*\* to enter your reason\./gi, 'காரணக் குறியீட்டைத் தேர்ந்தெடுக்கவும், அல்லது உங்கள் காரணத்தை எழுத **இங்கே தட்டச்சு செய்** என்பதை அழுத்தவும்.')
      .replace(/Choose the matching reason code to continue\./gi, 'தொடர பொருத்தமான காரணக் குறியீட்டைத் தேர்ந்தெடுக்கவும்.')
      .replace(/^Reason:/gim, 'காரணம்:')
      .replace(/^Reason code:/gim, 'காரணக் குறியீடு:');
  }

  // Generic soft localization for voice-style English sentences
  return localizeAssetAskReply(en);
}

function localizeAssetAskReply(en) {
  let t = String(en || '');
  const reps = [
    [/^Hi, I'm\s+/i, 'வணக்கம், நான் '],
    [/Status:\s*/gi, 'நிலை: '],
    [/Current status is\s+/gi, 'தற்போதைய நிலை '],
    [/Last maintenance:\s*/gi, 'கடைசி பராமரிப்பு: '],
    [/I went for maintenance around\s+/gi, 'நான் சுமார் இந்த தேதியில் பராமரிப்புக்குச் சென்றேன்: '],
    [/Reason:\s*/gi, 'காரணம்: '],
    [/Type:\s*/gi, 'வகை: '],
    [/Maintenance status:\s*/gi, 'பராமரிப்பு நிலை: '],
    [/No upcoming maintenance on file\./gi, 'வரவிருக்கும் பராமரிப்பு பதிவு இல்லை.'],
    [/No open breakdown reports right now\./gi, 'இப்போது திறந்த பிரேக்டவுன் அறிக்கைகள் இல்லை.'],
    [/I found several assets for\s+/i, 'இதற்கு பல அசெட்கள் கிடைத்தன: '],
    [/Which one should I answer as\?/i, 'எதைப் பற்றி பதிலளிக்க வேண்டும்?'],
    [/I couldn't find that asset\./i, 'அந்த அசெட்டைக் கண்டுபிடிக்க முடியவில்லை.'],
    [/Try including the machine name.*/i, 'இயந்திரப் பெயரைச் சேர்த்து மீண்டும் முயற்சிக்கவும் (எ.கா. ஃபர்னேஸ் கடைசி பராமரிப்பு).'],
    [/Active/g, 'செயலில்'],
    [/unknown/gi, 'தெரியவில்லை'],
  ];
  for (const [re, ta] of reps) t = t.replace(re, ta);
  return t;
}

function localizePayload(payload, lang) {
  if (!payload || lang !== 'ta') {
    return payload
      ? {
          ...payload,
          lang: payload.lang || 'en',
          suggestions: localizeSuggestions(payload.suggestions, 'en'),
        }
      : payload;
  }
  const intent = payload.intent || null;
  const facts = payload.facts || {};
  return {
    ...payload,
    lang: 'ta',
    reply: buildTamilReply(intent, payload.reply, facts),
    confirm_prompt: payload.confirm_prompt
      ? buildTamilReply('create_cm', payload.confirm_prompt, facts)
      : payload.confirm_prompt,
    suggestions: localizeSuggestions(payload.suggestions, 'ta'),
    links: localizeLinks(payload.links, 'ta'),
  };
}

const WELCOME_TA =
  'வணக்கம் — நான் **RIO AI**. தட்டச்சு செய்யுங்கள் அல்லது **மைக்** அழுத்துங்கள். தமிழில் பேசினால் பதிலும் தமிழில் வரும். மாடியூல் / அறிக்கை, அசெட் கேள்வி, பராமரிப்பு அல்லது கவனம் தேவைப்பட்டதைக் கேளுங்கள்.';

module.exports = {
  hasTamilScript,
  detectLang,
  bridgeForIntent,
  localizePayload,
  localizeSuggestions,
  localizeSuggestion,
  buildTamilReply,
  localizeAssetAskReply,
  SUGGESTIONS_TA,
  WELCOME_TA,
};
