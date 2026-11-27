/* Generated after complete voice-pack validation. */
(function(){
  const root=typeof window!=='undefined'?window:self,GD=root.GD=root.GD||{};
  GD.VOICE_PACKS=Object.freeze({
  "cantonese-female": {
    "language": "cantonese",
    "gender": "female",
    "voice": "zh-HK-HiuGaaiNeural",
    "locale": "zh-HK",
    "ready": true,
    "clipCount": 73,
    "engine": "Microsoft stock neural speech",
    "sourceUrl": "https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=tts",
    "reviewStatus": "accepted",
    "reviewedOn": "2026-10-26",
    "clipSetSha256": "6ae6e89a4a09613adfdc2bc64bc64b72997c7442870986659e162989d6ecf027"
  },
  "cantonese-male": {
    "language": "cantonese",
    "gender": "male",
    "voice": "zh-HK-WanLungNeural",
    "locale": "zh-HK",
    "ready": true,
    "clipCount": 73,
    "engine": "Microsoft stock neural speech",
    "sourceUrl": "https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=tts",
    "reviewStatus": "accepted",
    "reviewedOn": "2026-10-26",
    "clipSetSha256": "59e53233d3c74712dc6ef2ed79c4cda38c44c32af23469be38f649f0881feb20"
  },
  "dongbei-female": {
    "language": "dongbei",
    "gender": "female",
    "voice": "zh-CN-liaoning-XiaobeiNeural",
    "locale": "zh-CN-liaoning",
    "ready": false,
    "clipCount": 0,
    "engine": "Microsoft stock neural speech",
    "sourceUrl": "https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=tts",
    "reviewStatus": "rejected",
    "reviewedOn": "2026-10-27",
    "rejection": "2026-10-27：用户确认河南话、东北话男女声均不太对；撤下此版本，换来源先做报牌小样。",
    "clipSetSha256": "6ce0344ab26b265d7ceec5f3d59e4e54c09b6dd788a1a39c6defa806b1e00982"
  },
  "sichuan-male": {
    "reviewStatus": "unreviewed",
    "language": "sichuan",
    "gender": "male",
    "voice": "Eric",
    "engine": "Qwen3-TTS-12Hz-1.7B-CustomVoice",
    "backend": "mlx-audio",
    "quantizationBits": 4,
    "modelSha256": "45a5b5ccd3cc473b9d3890ea922937036b56b948e8bd8c678e725329abdd1d00",
    "tokenizerSha256": "836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258",
    "dialect": "Sichuan, Chengdu",
    "delivery": "natural native-dialect game calls",
    "sourceUrl": "https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
    "license": "Apache-2.0",
    "licenseUrl": "https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice/blob/main/LICENSE",
    "instruct": "沿用 Eric 爽朗、略带沙哑、有共鸣的成年男声音色。用自然成都话报牌，语气利落随和，像朋友打牌，声音饱满，避免播音腔和夸张喊叫。",
    "ready": true,
    "clipCount": 73,
    "clipSetSha256": "8aa90893f4c0052f9a548e4502902a04ce0a1bcbfaa56bad10fd2ec9ea7d0b8a"
  },
  "sichuan-female": {
    "reviewStatus": "rejected",
    "language": "sichuan",
    "gender": "female",
    "voice": "VoxCPM2-original-23681",
    "engine": "VoxCPM2-4bit",
    "delivery": "AI-generated",
    "sourceUrl": "https://huggingface.co/mlx-community/VoxCPM2-4bit",
    "licenseUrl": "https://github.com/OpenBMB/VoxCPM/blob/main/LICENSE",
    "seed": 23681,
    "instruct": "四川成都本地成年女性，声音自然朴实，中等音高。像平时和朋友打牌一样平静说话，用四川话发音。短句直接说完，收尾干脆，不表演，不撒娇，不拖长尾音。",
    "generationInstruction": "四川话，成年女声，平常说话，短促收尾。",
    "generationRevision": 3,
    "syntheticReferenceSha256": "b0a4087aa74c1d3ea01b8323139dcf6e9f4b7b97238711dfbfb23d93ea2886cc",
    "ready": false,
    "clipCount": 0,
    "clipSetSha256": "e4360aeb7b248d1dd5803d519c53b330cc1c03d8dfd0be635def06aba48adce3",
    "rejection": "新版四川女声仍然不对味，未达到方言口音要求",
    "reviewedOn": "2026-10-26",
    "lastRejectedAudition": {
      "voice": "zh-CN-XiaoxiaoDialectsNeural",
      "locale": "zh-CN-sichuan",
      "date": "2026-10-27",
      "sha256": "579fea3de2d3e06ef0e7a1518b3127b7c1a99855eba127bfd230db3c055cf59e",
      "reason": "User rejected the new source audition; do not build a full pack from this version."
    }
  },
  "shanghai-female": {
    "reviewStatus": "sample-approved",
    "language": "shanghai",
    "gender": "female",
    "voice": "wuu-CN-XiaotongNeural",
    "locale": "wuu-CN",
    "reviewEvidence": {
      "date": "2026-10-27",
      "sample": "test/fixtures/voice-auditions/2026-10-27/shanghai-female-xiaotong.mp3",
      "scope": "User approved the five-phrase audition and authorized completing this speaker pack.",
      "sampleSha256": "969c683467011a211a8b1f7eb5916a8c572d57975be4e8b44635bb34be68118a"
    },
    "engine": "Microsoft Azure neural speech",
    "sourceUrl": "https://fuym.cn/",
    "licenseUrl": "https://fuym.cn/faq.html",
    "delivery": "AI-generated",
    "generationScriptSha256": "732f6ceb53342d0f1077e05c54263631413099bbcf8a9797e4de1e003c36e7f4",
    "ready": true,
    "clipCount": 73,
    "clipSetSha256": "3586ccfe96788e4e7596abc2714f679e0b707ba63c572bf4eb1bf02605bd3b17",
    "masterSourceUrl": "https://fuym.cn/storage/generated/mp3/399236254_1793066997.mp3"
  },
  "shanghai-male": {
    "reviewStatus": "sample-approved",
    "language": "shanghai",
    "gender": "male",
    "voice": "wuu-CN-YunzheNeural",
    "locale": "wuu-CN",
    "reviewEvidence": {
      "date": "2026-10-27",
      "sample": "test/fixtures/voice-auditions/2026-10-27/shanghai-male-yunzhe.mp3",
      "scope": "User approved the five-phrase audition and authorized completing this speaker pack.",
      "sampleSha256": "2e2c46ca7e7871d706868ef6846f8cdd7678d4d1a896ac57bb44123989dac29f"
    },
    "engine": "Microsoft Azure neural speech",
    "sourceUrl": "https://fuym.cn/",
    "licenseUrl": "https://fuym.cn/faq.html",
    "delivery": "AI-generated",
    "generationScriptSha256": "a73eb85691868a846199c3164830f2dbb8660c392d2801be6232f9edd32fbd58",
    "ready": true,
    "clipCount": 73,
    "clipSetSha256": "c3875f4a72533664494601f11d933cf442de7f897068ff5cb69e5a8824a2aeb6",
    "masterSourceUrl": "https://fuym.cn/storage/generated/mp3/953685997_1793066806.mp3"
  },
  "henan-female": {
    "reviewStatus": "sample-approved",
    "language": "henan",
    "gender": "female",
    "voice": "zh-CN-XiaoxiaoDialectsNeural",
    "locale": "zh-CN-henan",
    "engine": "Microsoft Azure neural speech, dialect mode",
    "sourceUrl": "https://aitts.cc/multi-voice-tts",
    "licenseUrl": "https://aitts.cc/blog/free-tts-guide",
    "reviewEvidence": {
      "date": "2026-10-27",
      "sample": "test/fixtures/voice-auditions/henan-dongbei-2026-10-27/henan-female-xiaoxiao-dialects.mp3",
      "sampleSha256": "7b44efa136ae87af0a00c4284a37f5f3c3b164576d4e4613b5faa89d6ae38335",
      "scope": "User approved five-phrase Henan female audition and authorized the complete pack."
    },
    "delivery": "AI-generated",
    "generationScriptSha256": "458fb0a0e107c9bf953fcbc12649da0a54eb45c27f7f6e7c914bf22609d672a9",
    "masterSources": [
      {
        "part": 1,
        "sha256": "908a305e5824eda2f58e2db0781be453d4e9de84069e71c47970ad4149fb02e6",
        "durationSeconds": 37.332,
        "reports": 36,
        "internalGaps": 35
      },
      {
        "part": 2,
        "sha256": "18ad518248c5f5c7011156cec14e0e52dcd5b1cb22ea0b6613d941fc73b6ff99",
        "durationSeconds": 36.216,
        "reports": 36,
        "internalGaps": 35
      }
    ],
    "splitMinimumSilenceSeconds": 0.25,
    "requestedPauseSeconds": 2,
    "exportedPauseNote": "Public provider exported natural phrase gaps around 0.4 seconds. Exactly 35 internal gaps verified for each 36-report master before splitting.",
    "ready": true,
    "clipCount": 73,
    "clipSetSha256": "d224bbbc0e6e5cd08ad977a43c990b59c30f164e00fd4948806dafd4a9894239",
    "postProcessing": {
      "date": "2026-10-27",
      "reason": "User requested slower Henan female announcements.",
      "sourceClipSetSha256": "5b248b0d56c4a52e1d163d3d340be3c17ad3cb71f2099ff4ae8a7e2038e9e4c4",
      "tempo": 0.85,
      "preservesPitch": true,
      "leadingSeconds": 0.04,
      "trailingSeconds": 0.06,
      "filter": "atempo=0.85,adelay=40,apad=pad_dur=0.06",
      "scriptSha256": "b9700a079b84be8ae1747a000b11ab00d4d4bf8fc9d2a15b7ab8baf8ca3e6696"
    }
  },
  "henan-male": {
    "reviewStatus": "sample-approved",
    "language": "henan",
    "gender": "male",
    "voice": "zh-CN-henan-YundengNeural",
    "locale": "zh-CN-henan",
    "reviewEvidence": {
      "date": "2026-11-14",
      "sample": "test/fixtures/voice-auditions/2026-11-14/henan-male-yundeng.mp3",
      "sampleSha256": "f4e1aa21b315443d0cf21885de9215726b7647f2b32039c2000b9b6ebae5865c",
      "scope": "User approved the five-phrase audition and authorized completing this speaker pack."
    },
    "engine": "Microsoft Azure neural speech",
    "sourceUrl": "https://fuym.cn/",
    "licenseUrl": "https://fuym.cn/faq.html",
    "delivery": "AI-generated",
    "generationScriptSha256": "7e6dbc70d89f0f4f6b7fa65cbbaa39eca5ff7c184b12c8bddbb8d2a715373387",
    "ready": true,
    "clipCount": 73,
    "clipSetSha256": "16e0fddb6715510256e6486eef69e0288beaa4f8406defcd853a64b8f3bf8304"
  },
  "dongbei-male": {
    "reviewStatus": "sample-approved",
    "language": "dongbei",
    "gender": "male",
    "voice": "zh-CN-liaoning-YunbiaoNeural",
    "locale": "zh-CN-liaoning",
    "reviewEvidence": {
      "date": "2026-11-14",
      "sample": "test/fixtures/voice-auditions/2026-11-14/dongbei-male-yunbiao.mp3",
      "sampleSha256": "41ca14413bf839a2090b930792801977759193c594a88f73a8c11a86435004e6",
      "scope": "User approved the five-phrase audition and authorized completing this speaker pack."
    },
    "engine": "Microsoft Azure neural speech",
    "sourceUrl": "https://fuym.cn/",
    "licenseUrl": "https://fuym.cn/faq.html",
    "delivery": "AI-generated",
    "generationScriptSha256": "45662c3542aae3433fc0c03f99d9162c88e3d9f7c4c8611de8f5951ab537a876",
    "ready": true,
    "clipCount": 73,
    "clipSetSha256": "b0f7a85aa116ff2a25005c6e802d4f4ffdc2be0eebf5bed5f240086586feb5e4"
  },
  "funing-male": {
    "language": "funing",
    "gender": "male",
    "ready": false,
    "clipCount": 0,
    "reviewStatus": "rejected",
    "rejection": "现有试音未通过方言验收",
    "engine": "multiple speech engines"
  }
});
})();
