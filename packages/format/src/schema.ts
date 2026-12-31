// The JSON Schemas (2020-12) for flow files and the config. `bun run schema` in this package
// writes them to `schema/` for editors. Every object is closed (`additionalProperties: false`)
// so a misspelled key is an error on its own line. Unions are written as one closed object
// with optional keys where possible, so that an error points at the exact key, not at a
// whole `anyOf`. A `description` on a schema is used as the error message when no plainer
// message fits.

const kebab = '^[a-z0-9]+(-[a-z0-9]+)*$'
const valueName = '^[A-Za-z_][A-Za-z0-9_]*$'

/** `contains` is a selector by itself, and a piece with nothing in it would be in every text. */
const contains = {
  description: '`contains` needs some text to look for',
  type: 'string',
  pattern: '\\S',
} as const
const containsAlone = {
  contains: {
    propertyNames: { description: '`contains` goes alone in its selector', const: 'contains' },
  },
} as const

const selector = {
  description:
    'a selector is visible text, or an object with `id`, `text`, or both, or with `contains` alone',
  type: ['string', 'object'],
  minLength: 1,
  properties: {
    id: { type: 'string', minLength: 1 },
    text: { type: 'string', minLength: 1 },
    contains,
  },
  dependentSchemas: containsAlone,
  additionalProperties: false,
  minProperties: 1,
} as const

const timeout = { type: 'integer', minimum: 0 } as const

const action = {
  description: 'an action is `back` or an object with exactly one action key',
  type: ['string', 'object'],
  pattern: '^back$',
  properties: {
    tap: selector,
    click: selector,
    type: {
      type: 'object',
      properties: { into: selector, text: { type: 'string' } },
      required: ['into', 'text'],
      additionalProperties: false,
    },
    scroll: {
      description: 'a scroll is `down`, `up` or `{ to: selector }`',
      type: ['string', 'object'],
      pattern: '^(down|up)$',
      properties: { to: selector },
      required: ['to'],
      additionalProperties: false,
    },
    // A selector, held as long as the provider holds; or `{ on, hold }`, held `hold` ms.
    longPress: {
      description:
        'a long press is a selector, or `{ on: selector, hold: ms }` to hold the element that long',
      type: ['string', 'object'],
      minLength: 1,
      properties: {
        id: { type: 'string', minLength: 1 },
        text: { type: 'string', minLength: 1 },
        contains,
        on: selector,
        hold: { type: 'integer', minimum: 1, maximum: 60000 },
      },
      dependentSchemas: containsAlone,
      additionalProperties: false,
      minProperties: 1,
      if: { type: 'object', anyOf: [{ required: ['on'] }, { required: ['hold'] }] },
      // biome-ignore lint/suspicious/noThenProperty: `then` is a JSON Schema keyword here.
      then: {
        required: ['on', 'hold'],
        propertyNames: {
          description: 'with `hold`, the selector goes in `on`',
          enum: ['on', 'hold'],
        },
      },
    },
    swipe: {
      description:
        'a swipe is `left`, `right`, `up`, `down`, or `{ on: selector, direction }` to start on an element',
      type: ['string', 'object'],
      pattern: '^(left|right|up|down)$',
      properties: { on: selector, direction: { enum: ['left', 'right', 'up', 'down'] } },
      required: ['on', 'direction'],
      additionalProperties: false,
    },
    back: { const: true },
    upload: {
      type: 'object',
      properties: {
        into: selector,
        file: { type: 'string', minLength: 1 },
        // Which system picker `into` opens on a phone; the web ignores it (one file chooser).
        picker: { enum: ['photos', 'files'] },
      },
      required: ['into', 'file'],
      additionalProperties: false,
    },
    // Web only (the providers' capabilities): a file from the disk dropped on an element.
    drop: {
      type: 'object',
      properties: { on: selector, file: { type: 'string', minLength: 1 } },
      required: ['on', 'file'],
      additionalProperties: false,
    },
    restart: { const: true },
    link: {
      type: 'object',
      properties: {
        path: { type: 'string', minLength: 1 },
        app: {
          description:
            "`app` is `closed`: the link starts the app (a link with the app running is the step's `open:`)",
          const: 'closed',
        },
      },
      required: ['path', 'app'],
      additionalProperties: false,
    },
    wait: {
      description:
        '`for`: a selector to wait for (and `timeout`); or `ms`: a plain pause, only for a product that waits on a clock',
      oneOf: [
        {
          type: 'object',
          properties: { for: selector, timeout },
          required: ['for'],
          additionalProperties: false,
        },
        {
          type: 'object',
          properties: { ms: { type: 'integer', minimum: 1, maximum: 120000 } },
          required: ['ms'],
          additionalProperties: false,
        },
      ],
    },
    // Phones only (validate): a push body delivered to the app, in the background or closed.
    notify: {
      type: 'object',
      properties: {
        payload: { type: 'string', minLength: 1 },
        app: {
          description: '`app` is `background` or `closed`: the state the app is in when it arrives',
          enum: ['background', 'closed'],
        },
      },
      required: ['payload', 'app'],
      additionalProperties: false,
    },
    tapNotification: { type: 'string', minLength: 1 },
  },
  additionalProperties: false,
  minProperties: 1,
  maxProperties: 1,
} as const

const statuses = ['ok', 'empty-state', 'loading', 'error', 'auth-wall', 'not-found'] as const

const expectation = {
  description:
    'an expect has exactly one of `visible`, `notVisible`, `text` or `status`, and may have `timeout`',
  type: 'object',
  properties: {
    visible: selector,
    notVisible: selector,
    status: { enum: statuses },
    text: {
      type: 'object',
      properties: { of: selector, equals: { type: 'string' } },
      required: ['of', 'equals'],
      additionalProperties: false,
    },
    timeout,
  },
  additionalProperties: false,
  oneOf: [
    { required: ['visible'] },
    { required: ['notVisible'] },
    { required: ['text'] },
    { required: ['status'] },
  ],
} as const

const saveSource = {
  description: 'a saved value comes from `textOf: selector` or `json: dot.path`',
  type: 'object',
  properties: { textOf: selector, json: { type: 'string', minLength: 1 } },
  additionalProperties: false,
  minProperties: 1,
  maxProperties: 1,
} as const

const maskItem = {
  description: 'a mask item is a selector or `{ rect: [x, y, width, height] }`',
  anyOf: [
    selector,
    {
      type: 'object',
      properties: {
        rect: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 },
      },
      required: ['rect'],
      additionalProperties: false,
    },
  ],
} as const

const platform = { enum: ['ios', 'android', 'web'] } as const

// `unset`: the app has never asked, so the system asks when it does (a new phone).
const permission = { enum: ['allow', 'deny', 'unset'] } as const

const stepKeys = {
  on: { type: 'string', minLength: 1 },
  screen: {
    description: 'a screen name uses letters, digits and the characters - _ : . / ? = &',
    type: 'string',
    pattern: '^[A-Za-z0-9:_./?=&-]+$',
  },
  only: { type: 'array', items: platform, minItems: 1, uniqueItems: true },
  open: { type: 'string', minLength: 1 },
  do: { type: 'array', items: action, minItems: 1 },
  call: {
    type: 'object',
    properties: {
      method: { enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
      path: { type: 'string', minLength: 1 },
      body: {},
      timeout: { type: 'integer', minimum: 1, maximum: 600000 },
      wait: { type: 'integer', minimum: 1, maximum: 600000 },
    },
    required: ['method', 'path'],
    additionalProperties: false,
  },
  run: { type: 'string', minLength: 1 },
  note: { type: 'string', minLength: 1, maxLength: 200 },
  expect: { type: 'array', items: expectation, minItems: 1 },
  save: {
    type: 'object',
    propertyNames: {
      description: 'a value name is letters, digits and `_`, and does not start with a digit',
      pattern: valueName,
    },
    additionalProperties: saveSource,
    minProperties: 1,
  },
  landmarks: { type: 'array', items: selector, minItems: 1 },
  mask: { type: 'array', items: maskItem, minItems: 1 },
  replaces: { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1 },
  use: { type: 'string', pattern: kebab },
  // On a `use:` step: that use runs its flow in full whatever the speed profile (speed spec 3.2).
  shortcuts: { enum: ['never'] },
  localStorage: {
    type: 'object',
    additionalProperties: { type: 'string' },
    minProperties: 1,
  },
  // `false`: the step's screen is never read nor kept; captured when left out.
  capture: { const: false },
  route: {
    description: 'a route is a path that starts with `/`, such as `/requests/[id]`',
    type: 'string',
    pattern: '^/',
  },
} as const

const step = {
  type: 'object',
  properties: stepKeys,
  additionalProperties: false,
  if: { type: 'object', required: ['use'] },
  // biome-ignore lint/suspicious/noThenProperty: `then` is a JSON Schema keyword here.
  then: {
    type: 'object',
    propertyNames: {
      description: 'a `use:` step takes no other key but `only:` and `shortcuts:`',
      enum: ['use', 'only', 'shortcuts'],
    },
  },
  else: {
    type: 'object',
    required: ['on'],
    propertyNames: {
      description: '`shortcuts:` goes on a `use:` step only',
      not: { const: 'shortcuts' },
    },
  },
} as const

export const flowSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:trazo:schema:flow',
  title: 'Trazo flow',
  type: 'object',
  properties: {
    name: {
      description: 'a flow name is kebab-case, such as `register-for-me`',
      type: 'string',
      pattern: kebab,
    },
    title: { type: 'string', minLength: 1 },
    description: { type: 'string' },
    from: {
      description: '`from` is `<flow>@<screen>`, such as `register-for-me@home`',
      type: 'string',
      pattern: '^[a-z0-9]+(-[a-z0-9]+)*@[^@\\s]+$',
    },
    shortcut: {
      description: 'a `shortcut` names the flow this one stands in for, such as `sign-in`',
      type: 'string',
      pattern: kebab,
    },
    needs: {
      type: 'array',
      items: {
        description: 'a value name is letters, digits and `_`, and does not start with a digit',
        type: 'string',
        pattern: valueName,
      },
      minItems: 1,
      uniqueItems: true,
    },
    environments: {
      type: 'array',
      items: {
        description: 'an environment name is kebab-case, such as `staging`',
        type: 'string',
        pattern: kebab,
      },
      minItems: 1,
      uniqueItems: true,
    },
    permissions: {
      description:
        "`permissions` gives the app, at the flow's start, `allow`, `deny` or `unset` per name: camera, contacts, location, microphone, photos, calendar, notifications",
      type: 'object',
      properties: {
        camera: permission,
        contacts: permission,
        location: permission,
        microphone: permission,
        photos: permission,
        calendar: permission,
        notifications: permission,
      },
      additionalProperties: false,
      minProperties: 1,
    },
    after: {
      description:
        '`after: relaunch` makes the flow after this one start with a relaunch: the flow changes what the system keeps for the app',
      enum: ['relaunch'],
    },
    fontScale: {
      description:
        "`fontScale` sets the phone's text size for the flow, as a multiple of the default 1: from 0.8 to 3.2, such as 1.5",
      type: 'number',
      minimum: 0.8,
      maximum: 3.2,
    },
    steps: { type: 'array', items: step, minItems: 1 },
  },
  required: ['name', 'title', 'steps'],
  additionalProperties: false,
} as const

// What a target says, but `kind`: an environment overrides these (`targets:` in an environment).
const targetKeys = {
  ios: { type: 'string', minLength: 1 },
  android: { type: 'string', minLength: 1 },
  scheme: { type: 'string', minLength: 1 },
  web: { type: 'string', minLength: 1 },
  url: { type: 'string', minLength: 1 },
  viewport: {
    type: 'object',
    properties: {
      width: { type: 'integer', minimum: 1 },
      height: { type: 'integer', minimum: 1 },
    },
    required: ['width', 'height'],
    additionalProperties: false,
  },
  build: {
    description: 'a `build` names the iOS `.app` and the Android `.apk` to install',
    type: 'object',
    properties: {
      ios: { type: 'string', minLength: 1 },
      android: { type: 'string', minLength: 1 },
    },
    additionalProperties: false,
    minProperties: 1,
  },
  resetKeychain: { type: 'boolean' },
  openTimeout: {
    description: 'an `openTimeout` is the ms a web page may take to open, such as `60000`',
    type: 'integer',
    minimum: 1000,
  },
  statuses: {
    description:
      '`statuses` lists, per status (`loading`, `error`, `auth-wall`, `empty-state`), the elements that mark it',
    type: 'object',
    properties: {
      loading: { type: 'array', items: selector, minItems: 1 },
      error: { type: 'array', items: selector, minItems: 1 },
      'auth-wall': { type: 'array', items: selector, minItems: 1 },
      'empty-state': { type: 'array', items: selector, minItems: 1 },
    },
    additionalProperties: false,
  },
  deepLinkGuard: { type: 'boolean' },
  resetLink: {
    description: 'a `resetLink` is a path of the app, such as `/test/reset`',
    type: 'string',
    pattern: '^/',
  },
  notificationLink: {
    description:
      'a `notificationLink` is a path of the app with `{payload}` in it, such as `/test/notify?payload={payload}`',
    type: 'string',
    pattern: '\\{payload\\}',
  },
} as const

const target = {
  type: 'object',
  properties: {
    kind: { enum: ['app', 'site', 'backend'] },
    ...targetKeys,
    screens: {
      description: '`screens` says where the app lists its routes: `{ expoRouter: <folder> }`',
      type: 'object',
      properties: { expoRouter: { type: 'string', minLength: 1 } },
      required: ['expoRouter'],
      additionalProperties: false,
    },
  },
  required: ['kind'],
  additionalProperties: false,
  if: { type: 'object', properties: { kind: { enum: ['site', 'backend'] } } },
  // biome-ignore lint/suspicious/noThenProperty: `then` is a JSON Schema keyword here.
  then: { type: 'object', required: ['url'] },
} as const

const valueSource = {
  description: 'a value is text, or `{ fromEnv: NAME }` to read it from an environment variable',
  type: ['string', 'object'],
  properties: {
    fromEnv: {
      description: 'a variable name is upper-case letters, digits and `_`, such as `APP_PIN`',
      type: 'string',
      pattern: '^[A-Z_][A-Z0-9_]*$',
    },
  },
  required: ['fromEnv'],
  additionalProperties: false,
} as const

/** `network`: the hosts a web run may reach (at the top of the config, or per environment). */
const network = {
  type: 'object',
  properties: {
    allow: {
      type: 'array',
      items: {
        description:
          'a host is an exact name or IP, such as `127.0.0.1` or `localhost`, with no scheme, path or wildcard; a port is ignored',
        type: 'string',
        pattern: '^(\\[[0-9A-Fa-f:.]+\\]|[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?)(:[0-9]{1,5})?$',
      },
      uniqueItems: true,
    },
  },
  required: ['allow'],
  additionalProperties: false,
} as const

/** `redact`: text `trazo publish` hides (at the top of the config, or per environment). */
const redact = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      target: { type: 'string', minLength: 1 },
      screens: { type: 'array', items: { type: 'string', minLength: 1 }, uniqueItems: true },
      text: {
        description: 'a `text` is a regular expression, such as `\\d` for every digit',
        type: 'string',
        minLength: 1,
      },
    },
    required: ['target', 'text'],
    additionalProperties: false,
  },
} as const

/** `publishSince`: the first run an export keeps, by id or by ISO date-time. */
const publishSince = {
  description:
    'a `publishSince` is a run id, such as `20260105-101500-ab12`, or an ISO date-time, such as `2026-01-05T10:00:00Z`',
  type: 'string',
  minLength: 1,
} as const

/** `publishUrl`: where the export will be served; the link preview needs an absolute address. */
const publishUrl = {
  description: 'a `publishUrl` is an http or https address, such as `https://example.org/trazo/`',
  type: 'string',
  pattern: '^https?://[^/?#\\s]+(/[^?#\\s]*)?$',
} as const

const environment = {
  type: 'object',
  properties: {
    default: { type: 'boolean' },
    protected: { type: 'boolean' },
    allFlows: { type: 'boolean' },
    servers: { type: 'array', items: { type: 'string', minLength: 1 }, uniqueItems: true },
    network,
    redact,
    publishSince,
    publishUrl,
    values: {
      type: 'object',
      propertyNames: {
        description: 'a value name is letters, digits and `_`, and does not start with a digit',
        pattern: valueName,
      },
      additionalProperties: valueSource,
    },
    targets: {
      type: 'object',
      additionalProperties: { type: 'object', properties: targetKeys, additionalProperties: false },
    },
  },
  additionalProperties: false,
} as const

export const configSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:trazo:schema:config',
  title: 'Trazo config (flows.config.yaml)',
  type: 'object',
  properties: {
    flows: { type: 'string', minLength: 1 },
    store: { type: 'string', minLength: 1 },
    targets: {
      type: 'object',
      propertyNames: {
        description: 'a target name is kebab-case, such as `backoffice`',
        pattern: kebab,
      },
      additionalProperties: target,
      minProperties: 1,
    },
    providers: {
      type: 'object',
      properties: {
        ios: { type: 'string', minLength: 1 },
        android: { type: 'string', minLength: 1 },
        web: { type: 'string', minLength: 1 },
      },
      additionalProperties: false,
    },
    repos: { type: 'object', additionalProperties: { type: 'string', minLength: 1 } },
    devices: {
      type: 'object',
      properties: { physical: { enum: ['allow', 'refuse'] } },
      additionalProperties: false,
    },
    network,
    redact,
    publishSince,
    publishUrl,
    startView: {
      description: 'the viewer opens on this view when its address names none',
      enum: ['overview', 'map', 'review', 'flows', 'runs', 'agent'],
    },
    speed: {
      type: 'object',
      properties: {
        default: {
          description: 'a profile name is kebab-case, such as `fast`',
          type: 'string',
          pattern: kebab,
        },
        profiles: {
          type: 'object',
          propertyNames: {
            description: 'a profile name is kebab-case, such as `fast`',
            pattern: kebab,
          },
          additionalProperties: {
            type: 'object',
            properties: {
              shortcuts: { enum: ['once', 'always', 'never'] },
              animations: { enum: ['on', 'off'] },
              settle: { enum: ['normal', 'quick'] },
              start: { enum: ['relaunch', 'reset'] },
              drive: { enum: ['maestro', 'agent'] },
              stillShots: { enum: ['changed', 'always'] },
              captureSave: { enum: ['background', 'inline'] },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    environments: {
      type: 'object',
      propertyNames: {
        description: 'an environment name is kebab-case, such as `staging`',
        pattern: kebab,
      },
      additionalProperties: environment,
      minProperties: 1,
    },
    servers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1 },
          command: { type: 'string', minLength: 1 },
          ready: {
            description:
              'a `ready` is a URL, or `{ url, status, contains }` with the answer it expects',
            type: ['string', 'object'],
            minLength: 1,
            properties: {
              url: { type: 'string', minLength: 1 },
              status: { type: 'integer', minimum: 100, maximum: 599 },
              contains: { type: 'string', minLength: 1 },
            },
            required: ['url'],
            additionalProperties: false,
          },
          timeout: { type: 'integer', minimum: 1 },
          platforms: {
            type: 'array',
            items: { enum: ['ios', 'android', 'web'] },
            minItems: 1,
            uniqueItems: true,
          },
        },
        required: ['name', 'command', 'ready'],
        additionalProperties: false,
      },
    },
  },
  required: ['targets'],
  additionalProperties: false,
} as const
