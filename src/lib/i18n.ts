import type { Locale, EqPreset } from '../types/studio';

export const DEFAULT_SCRIPT_HINGLISH = `Namaste dosto! Aaj ke is video mein hum seekhenge ki bina kisi mehenge mic ya paid software ke, apni voiceover audio ko bilkul studio jaisa clean aur crisp kaise banayein.

Sabse pehle apna script yahan likhein, Voice Profiles mein jakar apni aawaz ka chhota sa sample record karein, aur ek click mein WAV audio download karein.

Agar aapko yeh video pasand aaye, to like aur subscribe zaroor karein. Chaliye shuru karte hain!`;

export const SAMPLE_SCRIPTS: Array<{
  id: string;
  label: string;
  lang: string;
  text: string;
}> = [
  {
    id: 'yt-hinglish',
    label: 'YouTube Intro (Hinglish)',
    lang: 'hi-IN',
    text: DEFAULT_SCRIPT_HINGLISH,
  },
  {
    id: 'hindi-story',
    label: 'Hindi Fact Reel',
    lang: 'hi-IN',
    text: `क्या आप जानते हैं कि इंसान की आवाज़ दुनिया में सबसे ज़्यादा पहचान में आने वाली चीज़ है?\n\nजब हम किसी कहानी को सही ठहराव और साफ़ आवाज़ में सुनाते हैं, तो दर्शक आखिर तक वीडियो देखते हैं।\n\nआज ही अपनी स्क्रिप्ट को बेहतर वॉइसओवर के साथ रिकॉर्ड करें और अपने वीडियो की क्वालिटी बढ़ाएं।`,
  },
  {
    id: 'en-creator',
    label: 'Creator Intro (English)',
    lang: 'en-IN',
    text: `Welcome back everyone! In the next two minutes, I am going to walk you through a simple workflow that makes every video voiceover sound rich, clear, and effortless.\n\nNo monthly subscriptions, no API keys, and everything stays private right inside your browser.\n\nLet us jump straight into the setup.`,
  },
];

export const RECORD_PROMPTS: Record<'hi' | 'en', string> = {
  hi: 'नमस्ते, यह मेरी आवाज़ का सैंपल है। मैं अपने वीडियो के लिए साफ़ और नेचुरल वॉइसओवर रिकॉर्ड कर रहा हूँ ताकि हर शब्द बिल्कुल स्पष्ट सुनाई दे।',
  en: 'Hello, this is a clean sample of my speaking voice. I am recording at a comfortable, steady pace so my tone, warmth, and clarity are captured accurately for future video voiceovers.',
};

export const EQ_PRESETS: Record<
  EqPreset,
  {
    label: Record<Locale, string>;
    desc: Record<Locale, string>;
    warmth: number;
    presence: number;
    air: number;
    highPassHz: number;
  }
> = {
  natural: {
    label: { hinglish: 'Natural', en: 'Natural' },
    desc: { hinglish: 'Bilkul saaf, original tone', en: 'Clean balanced response' },
    warmth: 0,
    presence: 0,
    air: 0,
    highPassHz: 75,
  },
  youtube: {
    label: { hinglish: 'YouTube Crisp', en: 'YouTube Crisp' },
    desc: { hinglish: 'Tez clarity aur presence', en: 'Clear forward vocal presence' },
    warmth: 1.5,
    presence: 3.5,
    air: 2.5,
    highPassHz: 95,
  },
  podcast: {
    label: { hinglish: 'Podcast Warm', en: 'Podcast Warm' },
    desc: { hinglish: 'Gehri aur radio jaisi aawaz', en: 'Rich low-mid broadcast body' },
    warmth: 4,
    presence: 2,
    air: 1,
    highPassHz: 65,
  },
  reel: {
    label: { hinglish: 'Reel Punch', en: 'Reel Punch' },
    desc: { hinglish: 'Short videos ke liye energetic', en: 'Bright tight mix for mobile speakers' },
    warmth: 1,
    presence: 4.5,
    air: 3,
    highPassHz: 110,
  },
  matched: {
    label: { hinglish: 'My Voice Match', en: 'My Voice Match' },
    desc: { hinglish: 'Saved voice profile ke mutabik', en: 'Tuned to saved profile spectrum' },
    warmth: 2,
    presence: 2.5,
    air: 1.5,
    highPassHz: 85,
  },
};

export const COPY = {
  nav: {
    studio: { hinglish: 'Studio', en: 'Studio' },
    tts: { hinglish: 'Text to Voice', en: 'Text to Voice' },
    profiles: { hinglish: 'Voice Profiles', en: 'Voice Profiles' },
    booth: { hinglish: 'Voiceover Booth', en: 'Voiceover Booth' },
    exports: { hinglish: 'Exports', en: 'Exports' },
    newVoice: { hinglish: 'Record Voice', en: 'Record Voice' },
  },
  studio: {
    heading: { hinglish: 'Script Studio', en: 'Script Studio' },
    subheading: {
      hinglish: 'Script likhein, apni voice profile chunein, aur bina kisi API ke free audio aur subtitles banayein.',
      en: 'Write your script, choose a saved voice profile, and create zero-API audio and subtitles directly in your browser.',
    },
    activeVoice: { hinglish: 'Voice Profile', en: 'Voice Profile' },
    noVoice: { hinglish: 'Default Browser Voice', en: 'Default Browser Voice' },
    manageVoices: { hinglish: 'Manage Voices', en: 'Manage Voices' },
    systemVoice: { hinglish: 'Device Speech Voice', en: 'Device Speech Voice' },
    scriptLabel: { hinglish: 'Video Script', en: 'Video Script' },
    placeholder: {
      hinglish: 'Apna YouTube, Reel ya Shorts ka script yahan likhein...',
      en: 'Write or paste your YouTube, Reel, or video narration script here...',
    },
    previewVoice: { hinglish: 'Preview Voice', en: 'Preview Voice' },
    pauseSpeech: { hinglish: 'Pause', en: 'Pause' },
    resumeSpeech: { hinglish: 'Resume', en: 'Resume' },
    stopSpeech: { hinglish: 'Stop', en: 'Stop' },
    recordInBooth: { hinglish: 'Record in My Voice', en: 'Record in My Voice' },
    captureWav: { hinglish: 'Capture Speech WAV', en: 'Capture Speech WAV' },
    downloadSrt: { hinglish: 'Download SRT', en: 'Download SRT' },
    localPack: { hinglish: 'Free AI Clone Pack', en: 'Free AI Clone Pack' },
    clearScript: { hinglish: 'Clear', en: 'Clear' },
    tuningTitle: { hinglish: 'Voice & Mastering', en: 'Voice & Mastering' },
    pitchLabel: { hinglish: 'Pitch Shift', en: 'Pitch Shift' },
    speedLabel: { hinglish: 'Speaking Speed', en: 'Speaking Speed' },
    eqLabel: { hinglish: 'Studio EQ Preset', en: 'Studio EQ Preset' },
    warmthLabel: { hinglish: 'Bass Warmth', en: 'Bass Warmth' },
    presenceLabel: { hinglish: 'Vocal Clarity', en: 'Vocal Clarity' },
    highPassLabel: { hinglish: 'Noise Cut (High-Pass)', en: 'Noise Cut (High-Pass)' },
    pauseLabel: { hinglish: 'Line Pause', en: 'Line Pause' },
    normalizeLabel: { hinglish: 'Auto Loudness Normalize', en: 'Auto Loudness Normalize' },
    trimLabel: { hinglish: 'Trim Silence Edges', en: 'Trim Silence Edges' },
    compressLabel: { hinglish: 'Broadcast Compressor', en: 'Broadcast Compressor' },
    honestNoteTitle: { hinglish: 'Zero-API Free Mode', en: 'Zero-API Free Mode' },
    honestNoteBody: {
      hinglish:
        'Browser bina API ke neural cloning model nahi chala sakta. Instant Preview aapke device ki TTS voice ko aapki pitch aur speed par chalata hai. 100% aapki asli aawaz mein WAV ke liye "Record in My Voice" use karein, ya true AI cloning ke liye Free AI Clone Pack (Python XTTS-v2) download karein.',
      en:
        'Browsers cannot run heavy neural voice cloning locally without an API. Instant Preview tunes your device speech voice to your saved pitch and pace. For 100% your real voice exported as mastered WAV, use "Record in My Voice"—or grab the Free AI Clone Pack to run open-source XTTS-v2 on your own PC.',
    },
    localGuideBtn: { hinglish: 'Open Free AI Clone Guide', en: 'Open Free AI Clone Guide' },
    words: { hinglish: 'words', en: 'words' },
    chars: { hinglish: 'chars', en: 'chars' },
    estDuration: { hinglish: 'est. duration', en: 'est. duration' },
    readingNow: { hinglish: 'Reading script...', en: 'Reading script...' },
  },
  profiles: {
    heading: { hinglish: 'Voice Profiles', en: 'Voice Profiles' },
    subheading: {
      hinglish: 'Apni aawaz record karein ya audio file upload karein. Sab kuch aapke browser mein privately save hota hai.',
      en: 'Record your voice or upload an audio clip. Analysis and storage stay private inside your browser.',
    },
    recordTab: { hinglish: 'Record Mic', en: 'Record Mic' },
    uploadTab: { hinglish: 'Upload Audio', en: 'Upload Audio' },
    voiceNameLabel: { hinglish: 'Voice Profile Name', en: 'Voice Profile Name' },
    voiceNamePlaceholder: { hinglish: 'Jaise: Meri Main Aawaz', en: 'e.g. My Studio Voice' },
    startRec: { hinglish: 'Start Recording', en: 'Start Recording' },
    stopRec: { hinglish: 'Stop Recording', en: 'Stop Recording' },
    saveProfile: { hinglish: 'Analyze & Save Profile', en: 'Analyze & Save Profile' },
    discardRec: { hinglish: 'Retake', en: 'Retake' },
    uploadPrompt: {
      hinglish: 'WAV, MP3, M4A, OGG ya WebM audio file chunein (10–60 sec best)',
      en: 'Choose a WAV, MP3, M4A, OGG, or WebM sample (10–60 sec recommended)',
    },
    browseFile: { hinglish: 'Choose Audio File', en: 'Choose Audio File' },
    savedTitle: { hinglish: 'Saved Profiles', en: 'Saved Profiles' },
    emptySaved: {
      hinglish: 'Abhi koi voice profile save nahi hai. Upar se apni pehli aawaz record ya upload karein.',
      en: 'No voice profiles saved yet. Record or upload your first voice sample above.',
    },
    useVoice: { hinglish: 'Use Voice', en: 'Use Voice' },
    activeBadge: { hinglish: 'Active', en: 'Active' },
    downloadSample: { hinglish: 'WAV', en: 'WAV' },
    delete: { hinglish: 'Delete', en: 'Delete' },
    promptHint: { hinglish: 'Record karte waqt yeh padhein:', en: 'Read this aloud while recording:' },
  },
  booth: {
    heading: { hinglish: 'Voiceover Booth', en: 'Voiceover Booth' },
    subheading: {
      hinglish: 'Teleprompter dekhte hue apni aawaz record karein ya koi rough audio upload karke studio-mastered WAV banayein.',
      en: 'Record your script with the live teleprompter or drop in a rough take to export studio-mastered WAV audio.',
    },
    startTake: { hinglish: 'Start Recording Take', en: 'Start Recording Take' },
    stopTake: { hinglish: 'Stop & Master', en: 'Stop & Master' },
    importAudio: { hinglish: 'Import Rough Audio', en: 'Import Rough Audio' },
    autoScroll: { hinglish: 'Auto Scroll', en: 'Auto Scroll' },
    resetScroll: { hinglish: 'Top', en: 'Top' },
    fontSize: { hinglish: 'Text Size', en: 'Text Size' },
    playRaw: { hinglish: 'Original', en: 'Original' },
    playMastered: { hinglish: 'Mastered', en: 'Mastered' },
    downloadWav: { hinglish: 'Download WAV', en: 'Download WAV' },
    saveToExports: { hinglish: 'Save to Exports', en: 'Save to Exports' },
    reprocess: { hinglish: 'Re-Apply Studio FX', en: 'Re-Apply Studio FX' },
    takeTitlePlaceholder: { hinglish: 'Voiceover title...', en: 'Voiceover title...' },
    noTakeYet: {
      hinglish: 'Abhi koi take record nahi hua. Upar Start Recording Take dabayein ya koi audio file import karein.',
      en: 'No take recorded yet. Start recording above or import an audio file to master and download as WAV.',
    },
  },
  exports: {
    heading: { hinglish: 'Exports Library', en: 'Exports Library' },
    subheading: {
      hinglish: 'Aapki sabhi mastered WAV files, voiceover takes aur samples yahan local browser storage mein surakshit hain.',
      en: 'All your mastered WAV voiceovers, takes, and saved voice samples stored locally on your device.',
    },
    searchPlaceholder: { hinglish: 'Search exports...', en: 'Search exports...' },
    allFilter: { hinglish: 'All', en: 'All' },
    takesFilter: { hinglish: 'Booth Takes', en: 'Booth Takes' },
    importsFilter: { hinglish: 'Imports', en: 'Imports' },
    samplesFilter: { hinglish: 'Voice Samples', en: 'Voice Samples' },
    emptyTitle: { hinglish: 'Abhi koi audio export save nahi hai', en: 'No saved audio exports yet' },
    emptyBody: {
      hinglish: 'Voiceover Booth mein take record karein ya rough audio import karke WAV download karein.',
      en: 'Record a take in the Voiceover Booth or import an audio clip to build your local export library.',
    },
    goToBooth: { hinglish: 'Open Voiceover Booth', en: 'Open Voiceover Booth' },
  },
} as const;

export function t(
  entry: Record<Locale, string>,
  locale: Locale,
): string {
  return entry[locale];
}
