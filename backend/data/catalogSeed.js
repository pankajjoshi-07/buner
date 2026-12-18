/**
 * Default catalog seed using verified working public CC0 / Blender / W3C streams
 * organized to match the app's categories (Movie, TV, Anime, ShortTV, Kids).
 */
const INITIAL_CATALOG = [
  {
    id: 'sintel',
    title: 'Sintel',
    type: 'movie',
    category: 'Anime',
    genres: ['Fantasy', 'Adventure', 'Animation'],
    year: 2010,
    rating: '8.7',
    duration: '1m',
    featured: true,
    accent: '#f97316',
    poster: '/assets/posters/sintel.svg',
    backdrop: '/assets/posters/sintel-wide.svg',
    description:
      'A wandering warrior named Sintel searches across harsh frozen lands for a young dragon she rescued and named Scales.',
    streamUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    seasons: []
  },
  {
    id: 'big-buck-bunny',
    title: 'Big Buck Bunny',
    type: 'movie',
    category: 'Kids',
    genres: ['Comedy', 'Family', 'Animation'],
    year: 2008,
    rating: '8.1',
    duration: '10m',
    featured: true,
    accent: '#22c55e',
    poster: '/assets/posters/bunny.svg',
    backdrop: '/assets/posters/bunny-wide.svg',
    description:
      'A peaceful, oversized rabbit takes clever and hilarious revenge on three mischievous rodents who disturb his quiet forest morning.',
    streamUrl: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    sources: [
      { label: 'HLS Adaptive (Auto/HD)', url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
      { label: 'MP4 Direct', url: 'https://media.w3.org/2010/05/bunny/movie.mp4' }
    ],
    seasons: []
  },
  {
    id: 'blender-chronicles',
    title: 'Open Cinema Chronicles',
    type: 'series',
    category: 'TV',
    genres: ['Sci-Fi', 'Adventure', 'Anthology'],
    year: 2024,
    rating: '8.9',
    duration: '2 Seasons',
    featured: true,
    accent: '#3b82f6',
    poster: '/assets/posters/chronicles.svg',
    backdrop: '/assets/posters/chronicles-wide.svg',
    description:
      'An anthology series following journeys across fantasy kingdoms, deep oceans, and animated worlds.',
    streamUrl: '',
    seasons: [
      {
        season: 1,
        title: 'Season 1: Origins',
        episodes: [
          {
            id: 'bc-s1e1',
            number: 1,
            title: 'The Dragon Trail',
            duration: '1m',
            description: 'Sintel begins her perilous quest across the northern mountains.',
            streamUrl: 'https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4',
            sources: [
              { label: 'MP4 480p', url: 'https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4' },
              { label: 'MP4 720p', url: 'https://download.blender.org/durian/trailer/sintel_trailer-720p.mp4' }
            ]
          },
          {
            id: 'bc-s1e2',
            number: 2,
            title: 'Into the Deep',
            duration: '1m',
            description: 'Ocean currents reveal hidden underwater ecosystems.',
            streamUrl: 'https://vjs.zencdn.net/v/oceans.mp4'
          },
          {
            id: 'bc-s1e3',
            number: 3,
            title: 'Forest Giant',
            duration: '10m',
            description: 'A gentle giant of the woods settles a score with three troublemakers.',
            streamUrl: 'https://media.w3.org/2010/05/bunny/movie.mp4'
          }
        ]
      },
      {
        season: 2,
        title: 'Season 2: Horizons',
        episodes: [
          {
            id: 'bc-s2e1',
            number: 1,
            title: 'Neon Jellyfish',
            duration: '10s',
            description: 'Bioluminescent drift through the midnight abyss.',
            streamUrl: 'https://test-videos.co.uk/vids/jellyfish/mp4/h264/720/Jellyfish_720_10s_1MB.mp4'
          },
          {
            id: 'bc-s2e2',
            number: 2,
            title: 'Woodland Prelude',
            duration: '1m',
            description: 'Morning breaks over the meadow.',
            streamUrl: 'https://media.w3.org/2010/05/bunny/trailer.mp4'
          }
        ]
      }
    ]
  },
  {
    id: 'oceans-deep',
    title: 'Oceans: Deep Blue',
    type: 'movie',
    category: 'Movie',
    genres: ['Documentary', 'Nature', '4K'],
    year: 2023,
    rating: '8.4',
    duration: '1m',
    featured: false,
    accent: '#06b6d4',
    poster: '/assets/posters/oceans.svg',
    backdrop: '/assets/posters/oceans-wide.svg',
    description:
      'Dive beneath the surface to witness sweeping ocean currents, schools of fish, and marine life in crisp detail.',
    streamUrl: 'https://vjs.zencdn.net/v/oceans.mp4',
    seasons: []
  },
  {
    id: 'tears-of-steel',
    title: 'Tears of Steel',
    type: 'movie',
    category: 'Movie',
    genres: ['Sci-Fi', 'Action', 'Cyberpunk'],
    year: 2012,
    rating: '8.4',
    duration: '12m',
    featured: false,
    accent: '#ef4444',
    poster: '/assets/posters/tears-of-steel.svg',
    backdrop: '/assets/posters/tears-of-steel-wide.svg',
    description:
      'In a dystopian future Amsterdam, warriors and scientists stage a desperate stand against a rising robotic threat.',
    streamUrl: 'https://download.blender.org/durian/trailer/sintel_trailer-720p.mp4',
    seasons: []
  },
  {
    id: 'velocity-shorts',
    title: 'Nature & Motion Shorts',
    type: 'series',
    category: 'ShortTV',
    genres: ['Short', 'Nature', 'Visual'],
    year: 2025,
    rating: '8.0',
    duration: '1 Season',
    featured: false,
    accent: '#eab308',
    poster: '/assets/posters/velocity.svg',
    backdrop: '/assets/posters/velocity-wide.svg',
    description:
      'Bite-sized high-definition visual shorts designed for quick streaming.',
    streamUrl: '',
    seasons: [
      {
        season: 1,
        title: 'Season 1',
        episodes: [
          {
            id: 'vs-s1e1',
            number: 1,
            title: 'Blooming Hour',
            duration: '10s',
            description: 'Macro study of a blossom opening in crisp light.',
            streamUrl: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4'
          },
          {
            id: 'vs-s1e2',
            number: 2,
            title: 'Abyssal Glow',
            duration: '10s',
            description: 'Slow-motion bioluminescence underwater.',
            streamUrl: 'https://test-videos.co.uk/vids/jellyfish/mp4/h264/720/Jellyfish_720_10s_1MB.mp4'
          },
          {
            id: 'vs-s1e3',
            number: 3,
            title: 'Sintel Flashback',
            duration: '10s',
            description: 'Quick action sequence from the fantasy short.',
            streamUrl: 'https://test-videos.co.uk/vids/sintel/mp4/h264/720/Sintel_720_10s_1MB.mp4'
          }
        ]
      }
    ]
  },
  {
    id: 'earth-pulse',
    title: 'Earth Pulse',
    type: 'movie',
    category: 'Movie',
    genres: ['Documentary', 'Sci-Fi'],
    year: 2024,
    rating: '7.9',
    duration: '1m',
    featured: false,
    accent: '#a855f7',
    poster: '/assets/posters/earth-pulse.svg',
    backdrop: '/assets/posters/earth-pulse-wide.svg',
    description:
      'An atmospheric journey exploring light, water, and natural landscapes.',
    streamUrl: 'https://media.w3.org/2010/05/video/movie_300.mp4',
    seasons: []
  },
  {
    id: 'bunny-chronicles',
    title: 'Meadow Adventures',
    type: 'series',
    category: 'Anime',
    genres: ['Animation', 'Comedy', 'Family'],
    year: 2025,
    rating: '8.2',
    duration: '1 Season',
    featured: false,
    accent: '#ec4899',
    poster: '/assets/posters/meadow.svg',
    backdrop: '/assets/posters/meadow-wide.svg',
    description:
      'Animated episodes from the woodland valley featuring classic slapstick adventures.',
    streamUrl: '',
    seasons: [
      {
        season: 1,
        title: 'Season 1',
        episodes: [
          {
            id: 'mc-s1e1',
            number: 1,
            title: 'Morning in the Woods',
            duration: '10s',
            description: 'A peaceful morning interrupted.',
            streamUrl: 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4'
          },
          {
            id: 'mc-s1e2',
            number: 2,
            title: 'The Grand Chase',
            duration: '10m',
            description: 'Full feature episode from the forest.',
            streamUrl: 'https://media.w3.org/2010/05/bunny/movie.mp4'
          }
        ]
      }
    ]
  }
];

module.exports = { INITIAL_CATALOG };
