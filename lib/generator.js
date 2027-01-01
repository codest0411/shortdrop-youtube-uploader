const NICHE_DATA = {
  general: {
    label: 'General / Viral',
    categoryId: '24',
    hashtags: ['#Shorts', '#Viral', '#Trending', '#FYP', '#Explore', '#MustWatch', '#YouTubeShorts', '#DailyVideo', '#ViralShorts', '#ReelItFeelIt'],
    tags: ['shorts', 'viral', 'trending', 'youtube shorts', 'must watch', 'fyp', 'explore']
  },
  tech: {
    label: 'Tech & AI',
    categoryId: '28',
    hashtags: ['#Shorts', '#Tech', '#AI', '#TechTips', '#Gadgets', '#Innovation', '#FutureTech', '#Coding', '#Productivity', '#TechTok', '#YouTubeShorts', '#Viral'],
    tags: ['tech', 'ai', 'tech tips', 'gadgets', 'technology', 'innovation', 'shorts']
  },
  gaming: {
    label: 'Gaming',
    categoryId: '20',
    hashtags: ['#Shorts', '#Gaming', '#Gamer', '#Gameplay', '#Clutch', '#GamingShorts', '#EpicMoment', '#ProGamer', '#VideoGames', '#Viral', '#YouTubeShorts'],
    tags: ['gaming', 'gamer', 'gameplay', 'gaming shorts', 'clutch', 'highlights', 'shorts']
  },
  fitness: {
    label: 'Fitness & Health',
    categoryId: '17',
    hashtags: ['#Shorts', '#Fitness', '#Workout', '#Gym', '#FitnessMotivation', '#HealthyLifestyle', '#Transformation', '#GymLife', '#FitTips', '#Viral', '#YouTubeShorts'],
    tags: ['fitness', 'workout', 'gym', 'fitness tips', 'health', 'motivation', 'shorts']
  },
  comedy: {
    label: 'Comedy & Memes',
    categoryId: '23',
    hashtags: ['#Shorts', '#Comedy', '#Funny', '#Meme', '#Relatable', '#Laugh', '#Humor', '#FunnyVideos', '#POV', '#Viral', '#YouTubeShorts'],
    tags: ['comedy', 'funny', 'memes', 'relatable', 'humor', 'funny shorts', 'shorts']
  },
  motivation: {
    label: 'Motivation & Mindset',
    categoryId: '22',
    hashtags: ['#Shorts', '#Motivation', '#Mindset', '#Success', '#SelfImprovement', '#Discipline', '#Inspiration', '#Grind', '#DailyMotivation', '#Viral', '#YouTubeShorts'],
    tags: ['motivation', 'mindset', 'success', 'discipline', 'self improvement', 'shorts']
  },
  food: {
    label: 'Food & Recipes',
    categoryId: '26',
    hashtags: ['#Shorts', '#Food', '#Recipe', '#Foodie', '#Cooking', '#Yummy', '#QuickRecipe', '#FoodLover', '#Homemade', '#Viral', '#YouTubeShorts'],
    tags: ['food', 'recipe', 'cooking', 'foodie', 'quick recipe', 'easy meal', 'shorts']
  },
  travel: {
    label: 'Travel & Lifestyle',
    categoryId: '19',
    hashtags: ['#Shorts', '#Travel', '#Wanderlust', '#TravelShorts', '#Explore', '#Adventure', '#BucketList', '#HiddenGems', '#Lifestyle', '#Viral', '#YouTubeShorts'],
    tags: ['travel', 'adventure', 'explore', 'lifestyle', 'hidden gems', 'travel vlog', 'shorts']
  },
  finance: {
    label: 'Finance & Business',
    categoryId: '27',
    hashtags: ['#Shorts', '#Finance', '#Money', '#Investing', '#Business', '#SideHustle', '#Wealth', '#FinancialFreedom', '#Entrepreneur', '#Viral', '#YouTubeShorts'],
    tags: ['finance', 'money', 'investing', 'business', 'side hustle', 'wealth', 'shorts']
  },
  diy: {
    label: 'DIY & How-To',
    categoryId: '26',
    hashtags: ['#Shorts', '#DIY', '#HowTo', '#LifeHacks', '#Tutorial', '#TipsAndTricks', '#Creative', '#Satisfying', '#Craft', '#Viral', '#YouTubeShorts'],
    tags: ['diy', 'how to', 'life hacks', 'tutorial', 'tips and tricks', 'shorts']
  },
  music: {
    label: 'Music & Dance',
    categoryId: '10',
    hashtags: ['#Shorts', '#Music', '#Dance', '#TrendingAudio', '#Song', '#Vibes', '#Musician', '#Cover', '#NewMusic', '#Viral', '#YouTubeShorts'],
    tags: ['music', 'dance', 'song', 'vibes', 'trending music', 'shorts']
  },
  education: {
    label: 'Education & Facts',
    categoryId: '27',
    hashtags: ['#Shorts', '#DidYouKnow', '#Facts', '#Education', '#LearnOnYouTube', '#MindBlown', '#Knowledge', '#Science', '#Interesting', '#Viral', '#YouTubeShorts'],
    tags: ['facts', 'did you know', 'education', 'learning', 'interesting facts', 'shorts']
  }
};

function cleanFilenameToTopic(filename) {
  if (!filename) return 'Amazing Moment';
  const base = filename
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b(vid|img|mov|mp4|short|shorts|final|edit|export|copy|v\d+|\d{6,})\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base || base.length < 3) return 'Must-See Viral Moment';
  return base.replace(/\b\w/g, (c) => c.toUpperCase());
}

function normalizeHashtag(tag) {
  const cleaned = String(tag || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/[^a-zA-Z0-9_]/g, '');
  return cleaned ? `#${cleaned}` : '';
}

function clampText(text, maxLen) {
  const s = String(text || '').trim();
  return s.length <= maxLen ? s : s.slice(0, maxLen - 1).trimEnd() + '…';
}

function buildTopicHashtags(topic) {
  const stopWords = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'into', 'how', 'why', 'you', 'are', 'was', 'not', 'but', 'all', 'can', 'just', 'one', 'out', 'about', 'must', 'see']);
  const words = String(topic || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w));
  const unique = [...new Set(words)].slice(0, 4);
  return unique.map((w) => `#${w.charAt(0).toUpperCase()}${w.slice(1)}`);
}

function generateSmartLocal({ filename, topic, niche = 'general', tone = 'hype', notes = '' }) {
  const nicheInfo = NICHE_DATA[niche] || NICHE_DATA.general;
  const subject = (topic || '').trim() || cleanFilenameToTopic(filename);
  const noteSnippet = (notes || '').trim();

  const titleTemplates = {
    hype: [
      `${subject} — Wait Until The End! 🔥 #Shorts`,
      `I Tried ${subject} And This Happened 😱 #Shorts`,
      `You Won't Believe ${subject}! 🤯 #Shorts`
    ],
    informative: [
      `Everything About ${subject} in 60 Seconds #Shorts`,
      `The Smart Way to Master ${subject} 💡 #Shorts`,
      `${subject}: What Nobody Tells You #Shorts`
    ],
    funny: [
      `POV: ${subject} Goes Completely Off Script 😂 #Shorts`,
      `Me Trying ${subject} For The First Time 💀 #Shorts`,
      `Why Is ${subject} Actually Like This?! 🤣 #Shorts`
    ],
    storytelling: [
      `The Real Story Behind ${subject}… #Shorts`,
      `How ${subject} Changed Everything For Me #Shorts`,
      `Nobody Expected This Part of ${subject} #Shorts`
    ],
    minimal: [
      `${subject} #Shorts`,
      `${subject} — Pure Vibes ✨ #Shorts`,
      `A Quick Look at ${subject} #Shorts`
    ]
  };

  const titles = (titleTemplates[tone] || titleTemplates.hype).map((t) => clampText(t, 100));

  const hookLines = {
    hype: `Watch till the very end — ${subject} turned out way crazier than expected!`,
    informative: `Here's a fast, no-fluff breakdown of ${subject} you can actually use today.`,
    funny: `Still laughing about how ${subject} actually went down. Tell me this isn't relatable.`,
    storytelling: `I didn't plan for ${subject} to go like this, but here's how it happened.`,
    minimal: `Keeping it simple — ${subject}.`
  };

  const descriptionParts = [
    hookLines[tone] || hookLines.hype,
    noteSnippet ? `\n${noteSnippet}` : '',
    `\nWhat do you think? Drop your thoughts in the comments below! 👇`,
    `Hit LIKE and SUBSCRIBE for more ${nicheInfo.label.toLowerCase()} Shorts every week! 🔔`
  ].filter(Boolean);

  const hashtagSet = new Set([
    '#Shorts',
    ...buildTopicHashtags(subject),
    ...nicheInfo.hashtags
  ]);
  const hashtags = [...hashtagSet].slice(0, 12);

  const tags = [
    ...new Set([
      ...nicheInfo.tags,
      ...subject.toLowerCase().split(/\s+/).filter((w) => w.length >= 3).slice(0, 6)
    ])
  ].slice(0, 15);

  return {
    source: 'smart-local',
    model: 'Built-in Viral Template Engine',
    titles,
    title: titles[0],
    description: clampText(descriptionParts.join('\n'), 4500),
    hashtags,
    tags,
    categoryId: nicheInfo.categoryId
  };
}

async function generateWithGemini({ apiKey, filename, topic, niche = 'general', tone = 'hype', notes = '', duration, width, height, frames = [] }) {
  const nicheInfo = NICHE_DATA[niche] || NICHE_DATA.general;
  const safeFrames = Array.isArray(frames) ? frames.slice(0, 3) : [];

  const prompt = [
    'You are an expert YouTube Shorts growth strategist who writes high-retention, viral metadata.',
    'Analyze the provided video details (and video keyframes if attached) and generate optimized YouTube Shorts metadata.',
    '',
    `Filename: ${filename || 'short.mp4'}`,
    topic ? `User topic/title hint: ${topic}` : '',
    `Niche: ${nicheInfo.label}`,
    `Tone: ${tone}`,
    notes ? `Extra context from creator: ${notes}` : '',
    duration ? `Duration: ${Math.round(duration)} seconds` : '',
    width && height ? `Resolution: ${width}x${height}` : '',
    '',
    'Rules:',
    '- Return STRICT valid JSON only with keys: titles (array of 3 punchy distinct titles, each <= 95 chars, hook-driven, include #Shorts in at least 2), description (engaging 2-4 line hook + CTA to comment/subscribe, do NOT dump hashtags inside description because we append them separately), hashtags (array of 10-14 trending relevant hashtags starting with #, MUST include #Shorts), tags (array of 8-14 plain lowercase SEO tags without #).',
    '- Make titles scroll-stopping, authentic, and free of spammy repetition.'
  ].filter(Boolean).join('\n');

  const parts = [{ text: prompt }];
  for (const frame of safeFrames) {
    if (typeof frame !== 'string') continue;
    const match = frame.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/);
    if (match) {
      parts.push({
        inlineData: {
          mimeType: match[1] === 'image/jpg' ? 'image/jpeg' : match[1],
          data: match[2]
        }
      });
    }
  }

  const model = 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.85,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini API error (${response.status}): ${errText.slice(0, 240)}`);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini API returned an empty response.');
  }

  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('Could not parse JSON from Gemini response.');
  }

  const parsed = JSON.parse(jsonMatch[0]);
  const titles = Array.isArray(parsed.titles) && parsed.titles.length
    ? parsed.titles.slice(0, 3).map((t) => clampText(t, 100))
    : [clampText(parsed.title || cleanFilenameToTopic(filename), 100)];

  const rawHashtags = Array.isArray(parsed.hashtags) ? parsed.hashtags : [];
  const hashtags = [...new Set(['#Shorts', ...rawHashtags.map(normalizeHashtag).filter(Boolean)])].slice(0, 15);
  const tags = Array.isArray(parsed.tags)
    ? [...new Set(parsed.tags.map((t) => String(t).replace(/^#+/, '').trim()).filter(Boolean))].slice(0, 15)
    : nicheInfo.tags;

  return {
    source: 'gemini',
    model: safeFrames.length ? `${model} (with ${safeFrames.length} video frames)` : model,
    titles,
    title: titles[0],
    description: clampText(parsed.description || '', 4500),
    hashtags,
    tags,
    categoryId: nicheInfo.categoryId
  };
}

module.exports = {
  NICHE_DATA,
  generateSmartLocal,
  generateWithGemini,
  normalizeHashtag,
  clampText
};
