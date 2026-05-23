// @ts-check
// Note: type annotations allow type checking and IDEs autocompletion

const lightCodeTheme = require('prism-react-renderer/themes/github');
const darkCodeTheme = require('prism-react-renderer/themes/dracula');

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'react-native-audio-player',
  tagline: 'Audio playback for React Native, Expo, and the web',
  // GitHub Pages project site: https://<org>.github.io/<repo>/
  url: 'https://anojht.github.io',
  baseUrl: '/react-native-audio-player/',
  onBrokenLinks: 'throw',
  onBrokenMarkdownLinks: 'warn',
  favicon: 'img/logo.png',
  organizationName: 'anojht',
  projectName: 'react-native-audio-player',
  deploymentBranch: 'main',
  trailingSlash: false,

  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          sidebarPath: require.resolve('./sidebars.js'),
          editUrl:
            'https://github.com/anojht/react-native-audio-player/tree/main/docs/',
        },
        theme: {
          customCss: require.resolve('./src/css/custom.css'),
        },
      }),
    ],
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      navbar: {
        title: 'react-native-audio-player',
        logo: {
          alt: 'react-native-audio-player logo',
          src: 'img/logo.svg',
        },
        items: [
          {
            type: 'doc',
            docId: 'intro',
            position: 'right',
            label: 'Intro',
          },
          {
            type: 'doc',
            docId: 'basics/installation',
            position: 'right',
            label: 'Docs',
          },
          {
            href: 'https://github.com/anojht/react-native-audio-player',
            position: 'right',
            className: 'header-github-link',
            'aria-label': 'GitHub repository',
          },
        ],
      },
      footer: {
        style: 'dark',
        links: [
          {
            title: 'Docs',
            items: [
              { label: 'Intro', to: '/docs/intro' },
              { label: 'Getting Started', to: '/docs/basics/installation' },
              { label: 'API Reference', to: '/docs/api/events' },
            ],
          },
          {
            title: 'Community',
            items: [
              {
                label: 'GitHub',
                href: 'https://github.com/anojht/react-native-audio-player',
              },
            ],
          },
        ],
        copyright: `Copyright © ${new Date().getFullYear()} — Apache-2.0 fork of react-native-track-player at the last Apache-2.0 commit.`,
      },
      prism: {
        theme: lightCodeTheme,
        darkTheme: darkCodeTheme,
      },
    }),
};

module.exports = config;
