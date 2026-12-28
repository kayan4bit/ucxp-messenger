import type { MetadataRoute } from 'next'

// UCXP MESSENGER — sitemap for the public marketing surfaces.
// App doors (/chat, /team/*) are intentionally excluded: they are
// authenticated products, not crawlable content.
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date()
  return [
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/', lastModified: now, changeFrequency: 'weekly', priority: 1 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/why', lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/team', lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/about', lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/features', lastModified: now, changeFrequency: 'monthly', priority: 0.8 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/story', lastModified: now, changeFrequency: 'weekly', priority: 0.7 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/security', lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/status', lastModified: now, changeFrequency: 'daily', priority: 0.5 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/investors', lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/changelog', lastModified: now, changeFrequency: 'weekly', priority: 0.5 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/press', lastModified: now, changeFrequency: 'monthly', priority: 0.4 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/terms', lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: 'https://ucxpmessenger-67kj.zai-ai.site/privacy', lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
  ]
}
