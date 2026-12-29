// The console receives only public metadata and variable names. Credentials stay in the host process.
export const providers = {
  fish: {
    name: 'Fish Audio', model: 'S3 Pro Free', env: ['FISH_AUDIO_S3_PRO_FREE_API_KEY'],
    docs: 'https://docs.fish.audio/developer-guide/getting-started/quickstart',
  },
  google: {
    name: 'Google Cloud', model: 'Standard / Chirp 3 HD', env: ['GOOGLE_TTS_API_KEY'],
    docs: 'https://cloud.google.com/text-to-speech/pricing',
    presets: [['cmn-CN-Standard-A', 'Standard A'], ['cmn-CN-Standard-B', 'Standard B'],
      ['cmn-CN-Chirp3-HD-Zephyr', 'Chirp 3 HD · Zephyr'], ['en-US-Standard-C', 'Standard C · English']],
  },
  azure: {
    name: 'Azure Speech', model: 'Neural', env: ['AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION'],
    docs: 'https://learn.microsoft.com/azure/ai-services/speech-service/rest-text-to-speech',
    presets: [['zh-CN-XiaoxiaoNeural', '晓晓'], ['zh-CN-YunxiNeural', '云希'], ['en-US-JennyNeural', 'Jenny']],
  },
  elevenlabs: {
    name: 'ElevenLabs', model: 'Flash v2.5', env: ['ELEVENLABS_API_KEY'],
    docs: 'https://elevenlabs.io/docs/api-reference/text-to-speech/convert',
    presets: [['6WwXjDDEMyNmFG95zycZ', 'Eldrin'], ['OZ0L6eISlOejga3XjDFt', 'Talia']],
  },
  xfyun: {
    name: 'iFLYTEK', model: 'WebAPI v2', env: ['XFYUN_APP_ID', 'XFYUN_API_PASSWORD'],
    docs: 'https://www.xfyun.cn/doc/tts/online_tts/API.html',
    presets: [['xiaoyan', '小燕'], ['aisjiuxu', '许久']],
  },
  volc: {
    name: 'Volcengine', model: 'Seed TTS 2.0', env: ['VOLC_TTS_API_KEY'],
    docs: 'https://docs.volcengine.com/docs/doubao-voice/http-chunked-sse-unidirectional-streaming-v3?lang=zh',
    presets: [['zh_female_vv_uranus_bigtts', 'Vivi'], ['zh_female_xiaohe_uranus_bigtts', '小何']],
  },
  tencent: {
    name: 'Tencent Cloud', model: 'TextToVoice', env: ['TENCENTCLOUD_SECRET_ID', 'TENCENTCLOUD_SECRET_KEY'],
    docs: 'https://cloud.tencent.com/document/product/1073/37995',
    presets: [['101001', '智瑜'], ['101004', '智云']],
  },
  aliyun: {
    name: 'Alibaba Cloud', model: 'NLS · Shanghai', env: ['ALIYUN_NLS_APP_KEY', 'ALIYUN_NLS_TOKEN'],
    docs: 'https://help.aliyun.com/zh/isi/user-guide/restful-api-3',
    presets: [['xiaoyun', '小云'], ['xiaogang', '小刚']],
  },
  minimax: {
    name: 'MiniMax', model: 'Speech 2.8 Turbo', env: ['MINIMAX_API_KEY'],
    docs: 'https://platform.minimax.cn/docs/api-reference/speech-t2a-http',
    presets: [['male-qn-qingse', '青涩青年'], ['Chinese (Mandarin)_Warm_Bestie', '温暖闺蜜']],
  },
  mimo: {
    name: 'Xiaomi MiMo', model: 'mimo-v2.5-tts', env: ['MIMO_API_KEY'],
    docs: 'https://mimo.mi.com/docs/zh-CN/api/audio/tts-post',
    presetsOnly: true,
    presets: ['mimo_default', '冰糖', '茉莉', '苏打', '白桦', 'Mia', 'Chloe', 'Milo', 'Dean'].map(key => [key, key]),
  },
};

export const cloudSources = Object.keys(providers).filter(id => id !== 'fish');

export function cloudSource(voice) {
  return cloudSources.find(id => voice?.startsWith(id + ':'));
}

// IDs can come from config, a viewer assignment or the preview endpoint.
// Keep paths and SSML attributes free of delimiters, including for custom voices.
export function validCloudVoice(voice) {
  if (typeof voice !== 'string') return false;
  const id = cloudSource(voice);
  if (!id) return false;
  const key = voice.slice(id.length + 1);
  if (providers[id].presetsOnly) return providers[id].presets.some(([preset]) => key === preset);
  if (id === 'tencent') return /^[1-9]\d{0,9}$/u.test(key);
  if (id === 'azure' || id === 'google') return /^[a-z]{2,3}-[A-Z]{2}-[a-zA-Z0-9_-]{1,120}$/u.test(key);
  if (id === 'minimax') return /^[\p{L}0-9_(). -]{1,128}$/u.test(key) && key.trim() === key;
  return /^[a-zA-Z0-9_-]{1,128}$/u.test(key);
}

export function providerVoices(id, extra = [], names = {}) {
  const {name, presets} = providers[id];
  const labels = new Map(presets);
  for (const voice of extra) {
    if (!voice?.startsWith(id + ':') || !validCloudVoice(voice)) continue;
    const key = voice.slice(id.length + 1);
    if (!labels.has(key)) labels.set(key, names[voice] ?? key);
  }
  return [...labels].map(([key, label]) => ({
    name: id + ':' + key, identifier: id + ':' + key, engine: id, displayName: name + ' · ' + label,
  }));
}

export function missingCredentials(id, env = process.env) {
  return providers[id].env.filter(key => !env[key]?.trim());
}

export function providerInfo(environment = process.env) {
  return Object.entries(providers).map(([id, {name, model, env, docs, presetsOnly = false}]) => ({
    id, name, model, env, docs, presetsOnly, missing: missingCredentials(id, environment),
    voices: id === 'fish' ? [] : providerVoices(id),
  }));
}
