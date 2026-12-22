import type { MetadataRoute } from 'next'

// UCXP MESSENGER — sitemap for the public marketing surfaces.
// App doors (/chat, /team/*) are intentionally excluded: they are
// authenticated products, not crawlable content.
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date()
  return [
    { url: 'https://ucxpmessenger.space-z.ai/', lastModified: now, changeFrequency: 'weekly', priority: 1 },
    { url: 'https://ucxpmessenger.space-z.ai/why', lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: 'https://ucxpmessenger.space-z.ai/team', lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: 'https://ucxpmessenger.space-z.ai/about', lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: 'https://ucxpmessenger.space-z.ai/features', lastModified: now, changeFrequency: 'monthly', priority: 0.8 },
    { url: 'https://ucxpmessenger.space-z.ai/story', lastModified: now, changeFrequency: 'weekly', priority: 0.7 },
    { url: 'https://ucxpmessenger.space-z.ai/security', lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: 'https://ucxpmessenger.space-z.ai/status', lastModified: now, changeFrequency: 'daily', priority: 0.5 },
    { url: 'https://ucxpmessenger.space-z.ai/investors', lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    { url: 'https://ucxpmessenger.space-z.ai/changelog', lastModified: now, changeFrequency: 'weekly', priority: 0.5 },
    { url: 'https://ucxpmessenger.space-z.ai/press', lastModified: now, changeFrequency: 'monthly', priority: 0.4 },
    { url: 'https://ucxpmessenger.space-z.ai/terms', lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: 'https://ucxpmessenger.space-z.ai/privacy', lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
  ]
}
