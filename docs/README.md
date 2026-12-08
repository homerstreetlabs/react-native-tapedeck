# Website

This website is built using [Docusaurus 2](https://docusaurus.io/), a modern static website generator.

### Installation

```
$ yarn
```

### Local Development

```
$ yarn start
```

This command starts a local development server and opens up a browser window. Most changes are reflected live without having to restart the server.

### Build

```
$ yarn build
```

This command generates static content into the `build` directory and can be served using any static contents hosting service.

### Deployment (GitHub Pages)

The site is deployed to GitHub Pages with `yarn deploy`, which publishes to the `gh-pages` branch.

**Repo setup:** In GitHub go to **Settings → Pages → Build and deployment**: Source = **Deploy from a branch**, Branch = **gh-pages**, Folder = **/ (root)**. The site will be available at:

`https://homerstreetlabs.github.io/react-native-tapedeck/`

To deploy manually (e.g. with SSH):

```
$ USE_SSH=true yarn deploy
```

Or with a Git user:

```
$ GIT_USER=<Your GitHub username> yarn deploy
```
