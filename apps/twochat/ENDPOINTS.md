# ENDPOINTS.md — TwoChat

> **Generated file — do not hand-edit.** Source of truth is `src/manifest.ts` (Zod schemas). Regenerate with `pnpm gen:docs`.

Workspace chat (Slack-style): public channels, DMs, threads, reactions, pins, saved items, drafts, read state, attachments, notifications, and composed block messages (buttons, images, fields, task lists…) authored by humans AND agent bots — bots participate as first-class members via workspace API keys.

- **Shape**: backend+webapp
- **Base path (via Gateway)**: `/apps/twochat/api`
- **Capabilities**: search, ws, calls
- **Core deps**: core-data, core-platform, core-async

_Generated: 2026-12-04T22:44:24.548Z_

## Endpoints

### `POST /channels/:id/collab/stop` — stopCollaborator

Stops whatever collaborators (agent bots) are working on in this channel. Queued runs never start; a running one is aborted, files it already changed stay changed, and the bot posts what it did with roll-back buttons.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "stopped": {
      "type": "number"
    }
  },
  "required": [
    "stopped"
  ],
  "additionalProperties": false
}
```

### `POST /messages/:id/rollback` — rollbackToMessage

Rolls the conversation back to just before this message: it and everything after are hidden (kept, flagged), the collaborator's runs from there on are undone (its session is rewound and, with restoreFiles, its git-checkpointed files restored), and replies from cancelled runs are dropped. The client puts the message text back in the composer to edit and resend.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "restoreFiles": {
      "type": "boolean"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "hidden": {
      "type": "number"
    },
    "tasks": {
      "type": "number"
    }
  },
  "required": [
    "hidden",
    "tasks"
  ],
  "additionalProperties": false
}
```

### `POST /_svc/inbox` — serviceInbox

App-to-app message inbox (core-async relay). Authenticated by a control-plane-signed service token whose scope names the message type; the workspace comes from the token, never the body. Accepts twochat.collab.reply | edit | status | bot, dedupes on dedupeKey and enqueues into TwoChat's own queue.

- **Auth**: `public`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "type": {
      "type": "string"
    },
    "payload": {},
    "dedupeKey": {
      "type": "string"
    }
  },
  "required": [
    "type",
    "payload",
    "dedupeKey"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `GET /_svc/messages/schema` — serviceMessageSchema

Service token (scope twochat.messages.schema). The message-component JSON Schema plus the agent composing guide, with a version hash — what collaborators load via describe_message_format.

- **Auth**: `public`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "version": {
      "type": "string"
    },
    "guide": {
      "type": "string"
    },
    "schema": {}
  },
  "required": [
    "version",
    "guide",
    "schema"
  ],
  "additionalProperties": false
}
```

### `POST /_svc/messages/validate` — serviceMessageValidate

Service token (scope twochat.messages.validate). Checks an agent's {text, blocks} against the live message schema before it is relayed.

- **Auth**: `public`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "message": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string"
        },
        "blocks": {
          "type": "array",
          "items": {}
        }
      },
      "additionalProperties": false
    }
  },
  "required": [
    "message"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    },
    "error": {
      "type": "string"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `GET /channels` — listChannels

Every visible channel + DM for the caller, each with unread count, member list and last-activity. The sidebar's single bootstrap call.

- **Auth**: `session`

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "listId": {
        "type": [
          "string",
          "null"
        ]
      },
      "kind": {
        "type": "string",
        "enum": [
          "channel",
          "dm"
        ]
      },
      "name": {
        "type": "string"
      },
      "topic": {
        "type": [
          "string",
          "null"
        ]
      },
      "isReadOnly": {
        "type": "boolean"
      },
      "sourceProvider": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourceExternalId": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourceUrl": {
        "type": [
          "string",
          "null"
        ]
      },
      "avatarUrl": {
        "type": [
          "string",
          "null"
        ]
      },
      "dmKey": {
        "type": [
          "string",
          "null"
        ]
      },
      "position": {
        "type": "number"
      },
      "createdBy": {
        "type": [
          "string",
          "null"
        ]
      },
      "createdByType": {
        "type": "string",
        "enum": [
          "user",
          "bot"
        ]
      },
      "lastMessageAt": {
        "type": [
          "string",
          "null"
        ]
      },
      "archivedAt": {
        "type": [
          "string",
          "null"
        ]
      },
      "createdAt": {
        "type": "string"
      },
      "updatedAt": {
        "type": "string"
      },
      "unreadCount": {
        "type": "number"
      },
      "memberCount": {
        "type": "number"
      },
      "members": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "id": {
              "type": "string"
            },
            "type": {
              "type": "string",
              "enum": [
                "user",
                "bot"
              ]
            },
            "userId": {
              "type": [
                "string",
                "null"
              ]
            },
            "botId": {
              "type": [
                "string",
                "null"
              ]
            },
            "name": {
              "type": "string"
            },
            "avatarEmoji": {
              "type": [
                "string",
                "null"
              ]
            },
            "role": {
              "type": "string",
              "enum": [
                "member",
                "admin"
              ]
            }
          },
          "required": [
            "id",
            "type",
            "userId",
            "botId",
            "name",
            "avatarEmoji",
            "role"
          ],
          "additionalProperties": false
        }
      }
    },
    "required": [
      "id",
      "listId",
      "kind",
      "name",
      "topic",
      "isReadOnly",
      "sourceProvider",
      "sourceExternalId",
      "sourceUrl",
      "avatarUrl",
      "dmKey",
      "position",
      "createdBy",
      "createdByType",
      "lastMessageAt",
      "archivedAt",
      "createdAt",
      "updatedAt",
      "unreadCount",
      "memberCount",
      "members"
    ],
    "additionalProperties": false
  }
}
```

### `POST /channels` — createChannel

Creates a group channel. `botIds` optionally adds agent participants at create time. Names are unique per workspace among kind=channel.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1
    },
    "topic": {
      "type": "string"
    },
    "listId": {
      "type": "string"
    },
    "botIds": {
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  },
  "required": [
    "name"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "listId": {
      "type": [
        "string",
        "null"
      ]
    },
    "kind": {
      "type": "string",
      "enum": [
        "channel",
        "dm"
      ]
    },
    "name": {
      "type": "string"
    },
    "topic": {
      "type": [
        "string",
        "null"
      ]
    },
    "isReadOnly": {
      "type": "boolean"
    },
    "sourceProvider": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceExternalId": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "avatarUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "dmKey": {
      "type": [
        "string",
        "null"
      ]
    },
    "position": {
      "type": "number"
    },
    "createdBy": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdByType": {
      "type": "string",
      "enum": [
        "user",
        "bot"
      ]
    },
    "lastMessageAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "archivedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "updatedAt": {
      "type": "string"
    },
    "unreadCount": {
      "type": "number"
    },
    "memberCount": {
      "type": "number"
    },
    "members": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "type": {
            "type": "string",
            "enum": [
              "user",
              "bot"
            ]
          },
          "userId": {
            "type": [
              "string",
              "null"
            ]
          },
          "botId": {
            "type": [
              "string",
              "null"
            ]
          },
          "name": {
            "type": "string"
          },
          "avatarEmoji": {
            "type": [
              "string",
              "null"
            ]
          },
          "role": {
            "type": "string",
            "enum": [
              "member",
              "admin"
            ]
          }
        },
        "required": [
          "id",
          "type",
          "userId",
          "botId",
          "name",
          "avatarEmoji",
          "role"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "id",
    "listId",
    "kind",
    "name",
    "topic",
    "isReadOnly",
    "sourceProvider",
    "sourceExternalId",
    "sourceUrl",
    "avatarUrl",
    "dmKey",
    "position",
    "createdBy",
    "createdByType",
    "lastMessageAt",
    "archivedAt",
    "createdAt",
    "updatedAt",
    "unreadCount",
    "memberCount",
    "members"
  ],
  "additionalProperties": false
}
```

### `GET /channels/:id` — getChannel

One channel with members. Members (incl. bots) can read; membership is checked. Agents use this with their workspace API key.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "listId": {
      "type": [
        "string",
        "null"
      ]
    },
    "kind": {
      "type": "string",
      "enum": [
        "channel",
        "dm"
      ]
    },
    "name": {
      "type": "string"
    },
    "topic": {
      "type": [
        "string",
        "null"
      ]
    },
    "isReadOnly": {
      "type": "boolean"
    },
    "sourceProvider": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceExternalId": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "avatarUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "dmKey": {
      "type": [
        "string",
        "null"
      ]
    },
    "position": {
      "type": "number"
    },
    "createdBy": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdByType": {
      "type": "string",
      "enum": [
        "user",
        "bot"
      ]
    },
    "lastMessageAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "archivedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "updatedAt": {
      "type": "string"
    },
    "unreadCount": {
      "type": "number"
    },
    "memberCount": {
      "type": "number"
    },
    "members": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "type": {
            "type": "string",
            "enum": [
              "user",
              "bot"
            ]
          },
          "userId": {
            "type": [
              "string",
              "null"
            ]
          },
          "botId": {
            "type": [
              "string",
              "null"
            ]
          },
          "name": {
            "type": "string"
          },
          "avatarEmoji": {
            "type": [
              "string",
              "null"
            ]
          },
          "role": {
            "type": "string",
            "enum": [
              "member",
              "admin"
            ]
          }
        },
        "required": [
          "id",
          "type",
          "userId",
          "botId",
          "name",
          "avatarEmoji",
          "role"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "id",
    "listId",
    "kind",
    "name",
    "topic",
    "isReadOnly",
    "sourceProvider",
    "sourceExternalId",
    "sourceUrl",
    "avatarUrl",
    "dmKey",
    "position",
    "createdBy",
    "createdByType",
    "lastMessageAt",
    "archivedAt",
    "createdAt",
    "updatedAt",
    "unreadCount",
    "memberCount",
    "members"
  ],
  "additionalProperties": false
}
```

### `PATCH /channels/:id` — updateChannel

Rename / re-topic / (un)archive / reorder a channel.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "topic": {
      "type": [
        "string",
        "null"
      ]
    },
    "archived": {
      "type": "boolean"
    },
    "position": {
      "type": "number"
    },
    "listId": {
      "type": "string"
    },
    "isReadOnly": {
      "type": "boolean"
    },
    "sourceUrl": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "listId": {
      "type": [
        "string",
        "null"
      ]
    },
    "kind": {
      "type": "string",
      "enum": [
        "channel",
        "dm"
      ]
    },
    "name": {
      "type": "string"
    },
    "topic": {
      "type": [
        "string",
        "null"
      ]
    },
    "isReadOnly": {
      "type": "boolean"
    },
    "sourceProvider": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceExternalId": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "avatarUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "dmKey": {
      "type": [
        "string",
        "null"
      ]
    },
    "position": {
      "type": "number"
    },
    "createdBy": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdByType": {
      "type": "string",
      "enum": [
        "user",
        "bot"
      ]
    },
    "lastMessageAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "archivedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "updatedAt": {
      "type": "string"
    },
    "unreadCount": {
      "type": "number"
    },
    "memberCount": {
      "type": "number"
    },
    "members": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "type": {
            "type": "string",
            "enum": [
              "user",
              "bot"
            ]
          },
          "userId": {
            "type": [
              "string",
              "null"
            ]
          },
          "botId": {
            "type": [
              "string",
              "null"
            ]
          },
          "name": {
            "type": "string"
          },
          "avatarEmoji": {
            "type": [
              "string",
              "null"
            ]
          },
          "role": {
            "type": "string",
            "enum": [
              "member",
              "admin"
            ]
          }
        },
        "required": [
          "id",
          "type",
          "userId",
          "botId",
          "name",
          "avatarEmoji",
          "role"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "id",
    "listId",
    "kind",
    "name",
    "topic",
    "isReadOnly",
    "sourceProvider",
    "sourceExternalId",
    "sourceUrl",
    "avatarUrl",
    "dmKey",
    "position",
    "createdBy",
    "createdByType",
    "lastMessageAt",
    "archivedAt",
    "createdAt",
    "updatedAt",
    "unreadCount",
    "memberCount",
    "members"
  ],
  "additionalProperties": false
}
```

### `DELETE /channels/:id` — deleteChannel

Deletes a channel and (via FK cascade) its messages, members, pins and drafts.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `POST /channels/:id/join` — joinChannel

Adds the caller (user or bot) to a channel. Bots use this to enter channels they participate in.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `POST /channels/:id/leave` — leaveChannel

Removes the caller from a channel.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `POST /dms` — openDm

Opens (or returns the existing) direct-message channel between the caller and the given users/bots. dm_key is the stable sorted actor set.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "listId": {
      "type": "string"
    },
    "userIds": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "botIds": {
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  },
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "listId": {
      "type": [
        "string",
        "null"
      ]
    },
    "kind": {
      "type": "string",
      "enum": [
        "channel",
        "dm"
      ]
    },
    "name": {
      "type": "string"
    },
    "topic": {
      "type": [
        "string",
        "null"
      ]
    },
    "isReadOnly": {
      "type": "boolean"
    },
    "sourceProvider": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceExternalId": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "avatarUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "dmKey": {
      "type": [
        "string",
        "null"
      ]
    },
    "position": {
      "type": "number"
    },
    "createdBy": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdByType": {
      "type": "string",
      "enum": [
        "user",
        "bot"
      ]
    },
    "lastMessageAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "archivedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "updatedAt": {
      "type": "string"
    },
    "unreadCount": {
      "type": "number"
    },
    "memberCount": {
      "type": "number"
    },
    "members": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "type": {
            "type": "string",
            "enum": [
              "user",
              "bot"
            ]
          },
          "userId": {
            "type": [
              "string",
              "null"
            ]
          },
          "botId": {
            "type": [
              "string",
              "null"
            ]
          },
          "name": {
            "type": "string"
          },
          "avatarEmoji": {
            "type": [
              "string",
              "null"
            ]
          },
          "role": {
            "type": "string",
            "enum": [
              "member",
              "admin"
            ]
          }
        },
        "required": [
          "id",
          "type",
          "userId",
          "botId",
          "name",
          "avatarEmoji",
          "role"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "id",
    "listId",
    "kind",
    "name",
    "topic",
    "isReadOnly",
    "sourceProvider",
    "sourceExternalId",
    "sourceUrl",
    "avatarUrl",
    "dmKey",
    "position",
    "createdBy",
    "createdByType",
    "lastMessageAt",
    "archivedAt",
    "createdAt",
    "updatedAt",
    "unreadCount",
    "memberCount",
    "members"
  ],
  "additionalProperties": false
}
```

### `GET /channels/:id/messages` — listMessages

Channel history, newest-last, keyset-paginated with `before` = "<createdAtISO>~<messageId>". Agents poll this to catch up.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "before": {
      "type": "string"
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "messages": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "channelId": {
            "type": "string"
          },
          "authorType": {
            "type": "string",
            "enum": [
              "user",
              "bot"
            ]
          },
          "userId": {
            "type": [
              "string",
              "null"
            ]
          },
          "botId": {
            "type": [
              "string",
              "null"
            ]
          },
          "authorName": {
            "type": "string"
          },
          "authorEmoji": {
            "type": [
              "string",
              "null"
            ]
          },
          "authorAvatarUrl": {
            "type": [
              "string",
              "null"
            ]
          },
          "externalId": {
            "type": [
              "string",
              "null"
            ]
          },
          "sourceUrl": {
            "type": [
              "string",
              "null"
            ]
          },
          "text": {
            "type": "string"
          },
          "blocks": {
            "anyOf": [
              {
                "maxItems": 50,
                "type": "array",
                "items": {
                  "oneOf": [
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "markdown"
                        },
                        "text": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "text"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "rich-text"
                        },
                        "elements": {
                          "minItems": 1,
                          "type": "array",
                          "items": {
                            "oneOf": [
                              {
                                "type": "object",
                                "properties": {
                                  "type": {
                                    "type": "string",
                                    "const": "text"
                                  },
                                  "text": {
                                    "type": "string"
                                  }
                                },
                                "required": [
                                  "type",
                                  "text"
                                ],
                                "additionalProperties": false
                              },
                              {
                                "type": "object",
                                "properties": {
                                  "type": {
                                    "type": "string",
                                    "const": "mention"
                                  },
                                  "kind": {
                                    "type": "string",
                                    "enum": [
                                      "user",
                                      "bot"
                                    ]
                                  },
                                  "id": {
                                    "type": "string"
                                  },
                                  "label": {
                                    "type": "string"
                                  }
                                },
                                "required": [
                                  "type",
                                  "kind",
                                  "id",
                                  "label"
                                ],
                                "additionalProperties": false
                              }
                            ]
                          }
                        }
                      },
                      "required": [
                        "type",
                        "elements"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "divider"
                        }
                      },
                      "required": [
                        "type"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "image"
                        },
                        "url": {
                          "type": "string"
                        },
                        "alt": {
                          "type": "string"
                        },
                        "title": {
                          "type": "string"
                        },
                        "width": {
                          "type": "integer",
                          "exclusiveMinimum": 0,
                          "maximum": 1200
                        }
                      },
                      "required": [
                        "type",
                        "url"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "actions"
                        },
                        "elements": {
                          "minItems": 1,
                          "maxItems": 5,
                          "type": "array",
                          "items": {
                            "type": "object",
                            "properties": {
                              "type": {
                                "type": "string",
                                "const": "button"
                              },
                              "actionId": {
                                "type": "string",
                                "minLength": 1
                              },
                              "text": {
                                "type": "string"
                              },
                              "style": {
                                "type": "object",
                                "properties": {
                                  "tone": {
                                    "type": "string",
                                    "enum": [
                                      "default",
                                      "primary",
                                      "danger"
                                    ]
                                  },
                                  "disabled": {
                                    "type": "boolean"
                                  }
                                },
                                "additionalProperties": false
                              },
                              "value": {
                                "type": "string"
                              },
                              "confirm": {
                                "type": "object",
                                "properties": {
                                  "title": {
                                    "type": "string"
                                  },
                                  "text": {
                                    "type": "string"
                                  },
                                  "confirmText": {
                                    "default": "Confirm",
                                    "type": "string"
                                  },
                                  "denyText": {
                                    "default": "Cancel",
                                    "type": "string"
                                  },
                                  "tone": {
                                    "type": "string",
                                    "enum": [
                                      "default",
                                      "danger"
                                    ]
                                  }
                                },
                                "required": [
                                  "text",
                                  "confirmText",
                                  "denyText"
                                ],
                                "additionalProperties": false
                              }
                            },
                            "required": [
                              "type",
                              "actionId",
                              "text"
                            ],
                            "additionalProperties": false
                          }
                        }
                      },
                      "required": [
                        "type",
                        "elements"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "link-button"
                        },
                        "text": {
                          "type": "string"
                        },
                        "url": {
                          "type": "string"
                        },
                        "style": {
                          "type": "object",
                          "properties": {
                            "tone": {
                              "type": "string",
                              "enum": [
                                "default",
                                "primary",
                                "danger"
                              ]
                            },
                            "disabled": {
                              "type": "boolean"
                            }
                          },
                          "additionalProperties": false
                        }
                      },
                      "required": [
                        "type",
                        "text",
                        "url"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "field"
                        },
                        "label": {
                          "type": "string"
                        },
                        "value": {
                          "type": "string"
                        },
                        "short": {
                          "type": "boolean"
                        }
                      },
                      "required": [
                        "type",
                        "label",
                        "value"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "context"
                        },
                        "elements": {
                          "minItems": 1,
                          "type": "array",
                          "items": {
                            "type": "object",
                            "properties": {
                              "text": {
                                "type": "string"
                              },
                              "styles": {
                                "type": "object",
                                "properties": {
                                  "bold": {
                                    "type": "boolean"
                                  },
                                  "italic": {
                                    "type": "boolean"
                                  },
                                  "strike": {
                                    "type": "boolean"
                                  },
                                  "code": {
                                    "type": "boolean"
                                  }
                                },
                                "additionalProperties": false
                              },
                              "mention": {
                                "type": "object",
                                "properties": {
                                  "kind": {
                                    "type": "string",
                                    "enum": [
                                      "user",
                                      "bot",
                                      "channel"
                                    ]
                                  },
                                  "id": {
                                    "type": "string"
                                  },
                                  "label": {
                                    "type": "string"
                                  }
                                },
                                "required": [
                                  "kind",
                                  "id"
                                ],
                                "additionalProperties": false
                              }
                            },
                            "required": [
                              "text"
                            ],
                            "additionalProperties": false
                          }
                        }
                      },
                      "required": [
                        "type",
                        "elements"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "attachment"
                        },
                        "assetId": {
                          "type": "string"
                        },
                        "filename": {
                          "type": "string"
                        },
                        "contentType": {
                          "type": [
                            "string",
                            "null"
                          ]
                        },
                        "size": {
                          "type": "integer",
                          "minimum": 0,
                          "maximum": 9007199254740991
                        }
                      },
                      "required": [
                        "type",
                        "assetId",
                        "filename"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "link-card"
                        },
                        "url": {
                          "type": "string"
                        },
                        "title": {
                          "type": "string"
                        },
                        "description": {
                          "type": "string"
                        },
                        "imageUrl": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "url"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "quote"
                        },
                        "text": {
                          "type": "string"
                        },
                        "cite": {
                          "type": "string"
                        },
                        "url": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "text"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "status"
                        },
                        "state": {
                          "type": "string",
                          "enum": [
                            "info",
                            "success",
                            "warning",
                            "error",
                            "loading"
                          ]
                        },
                        "text": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "state",
                        "text"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "code"
                        },
                        "code": {
                          "type": "string"
                        },
                        "language": {
                          "type": "string"
                        },
                        "filename": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "code"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "task-list"
                        },
                        "title": {
                          "type": "string"
                        },
                        "tasks": {
                          "minItems": 1,
                          "type": "array",
                          "items": {
                            "type": "object",
                            "properties": {
                              "text": {
                                "type": "string"
                              },
                              "done": {
                                "type": "boolean"
                              }
                            },
                            "required": [
                              "text",
                              "done"
                            ],
                            "additionalProperties": false
                          }
                        }
                      },
                      "required": [
                        "type",
                        "tasks"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "callout"
                        },
                        "tone": {
                          "default": "info",
                          "type": "string",
                          "enum": [
                            "info",
                            "success",
                            "warning",
                            "danger"
                          ]
                        },
                        "title": {
                          "type": "string"
                        },
                        "text": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "tone",
                        "text"
                      ],
                      "additionalProperties": false
                    }
                  ]
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "replyToId": {
            "type": [
              "string",
              "null"
            ]
          },
          "replyTo": {
            "anyOf": [
              {
                "type": "object",
                "properties": {
                  "id": {
                    "type": "string"
                  },
                  "authorName": {
                    "type": "string"
                  },
                  "snippet": {
                    "type": "string"
                  }
                },
                "required": [
                  "id",
                  "authorName",
                  "snippet"
                ],
                "additionalProperties": false
              },
              {
                "type": "null"
              }
            ]
          },
          "editedAt": {
            "type": [
              "string",
              "null"
            ]
          },
          "deletedAt": {
            "type": [
              "string",
              "null"
            ]
          },
          "createdAt": {
            "type": "string"
          },
          "reactions": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "emoji": {
                  "type": "string"
                },
                "count": {
                  "type": "number"
                },
                "mine": {
                  "type": "boolean"
                }
              },
              "required": [
                "emoji",
                "count",
                "mine"
              ],
              "additionalProperties": false
            }
          },
          "pinned": {
            "type": "boolean"
          },
          "saved": {
            "type": "boolean"
          }
        },
        "required": [
          "id",
          "channelId",
          "authorType",
          "userId",
          "botId",
          "authorName",
          "authorEmoji",
          "authorAvatarUrl",
          "externalId",
          "sourceUrl",
          "text",
          "blocks",
          "replyToId",
          "replyTo",
          "editedAt",
          "deletedAt",
          "createdAt",
          "reactions",
          "pinned",
          "saved"
        ],
        "additionalProperties": false
      }
    },
    "next": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "messages",
    "next"
  ],
  "additionalProperties": false
}
```

### `PUT /channels/:id/call` — inviteCall

Starts a 45-second audio/video ring for human members of a writable DM. Gateway identity and conversation membership are required.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "video": {
      "default": true,
      "type": "boolean"
    }
  },
  "required": [
    "id",
    "video"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "callId": {
      "type": "string"
    },
    "channelId": {
      "type": "string"
    },
    "callerId": {
      "type": "string"
    },
    "callerName": {
      "type": "string"
    },
    "video": {
      "type": "boolean"
    },
    "expiresAt": {
      "type": "string"
    },
    "recipients": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "livekitUrl": {
      "type": "string"
    }
  },
  "required": [
    "callId",
    "channelId",
    "callerId",
    "callerName",
    "video",
    "expiresAt",
    "recipients",
    "livekitUrl"
  ],
  "additionalProperties": false
}
```

### `GET /channels/:id/call` — getCall

Current DM call/ring visible to the signed-in member. Contains no LiveKit credential.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "call": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "callId": {
              "type": "string"
            },
            "channelId": {
              "type": "string"
            },
            "callerId": {
              "type": "string"
            },
            "callerName": {
              "type": "string"
            },
            "video": {
              "type": "boolean"
            },
            "expiresAt": {
              "type": "string"
            },
            "state": {
              "type": "string",
              "enum": [
                "ringing",
                "active"
              ]
            }
          },
          "required": [
            "callId",
            "channelId",
            "callerId",
            "callerName",
            "video",
            "expiresAt",
            "state"
          ],
          "additionalProperties": false
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "call"
  ],
  "additionalProperties": false
}
```

### `POST /channels/:id/call/join` — joinCall

Joins an unexpired ring and returns a short-lived, room-scoped LiveKit participant token. Call after the user accepts.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "callId": {
      "type": "string"
    },
    "video": {
      "default": true,
      "type": "boolean"
    }
  },
  "required": [
    "id",
    "video"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "callId": {
      "type": "string"
    },
    "channelId": {
      "type": "string"
    },
    "callerId": {
      "type": "string"
    },
    "callerName": {
      "type": "string"
    },
    "video": {
      "type": "boolean"
    },
    "expiresAt": {
      "type": "string"
    },
    "roomName": {
      "type": "string"
    },
    "token": {
      "type": "string"
    },
    "tokenExpiresAt": {
      "type": "string"
    },
    "participantIdentity": {
      "type": "string"
    },
    "livekitUrl": {
      "type": "string"
    }
  },
  "required": [
    "callId",
    "channelId",
    "callerId",
    "callerName",
    "video",
    "expiresAt",
    "roomName",
    "token",
    "tokenExpiresAt",
    "participantIdentity",
    "livekitUrl"
  ],
  "additionalProperties": false
}
```

### `DELETE /channels/:id/call` — endCall

Ends a DM call for all participants; only its caller or a joined participant may end it.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `POST /channels/:id/messages` — postMessage

Posts a message. Body is plain `text` and/or composed `blocks` (markdown, image, button rows, fields, code, task-lists… — src/blocks.ts). Mentions in context blocks and @name text notify those users. Single-level replies via `replyToId` (clamped to thread roots).

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "text": {
      "type": "string"
    },
    "blocks": {
      "maxItems": 50,
      "type": "array",
      "items": {
        "oneOf": [
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "markdown"
              },
              "text": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "text"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "rich-text"
              },
              "elements": {
                "minItems": 1,
                "type": "array",
                "items": {
                  "oneOf": [
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "text"
                        },
                        "text": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "text"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "mention"
                        },
                        "kind": {
                          "type": "string",
                          "enum": [
                            "user",
                            "bot"
                          ]
                        },
                        "id": {
                          "type": "string"
                        },
                        "label": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "kind",
                        "id",
                        "label"
                      ],
                      "additionalProperties": false
                    }
                  ]
                }
              }
            },
            "required": [
              "type",
              "elements"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "divider"
              }
            },
            "required": [
              "type"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "image"
              },
              "url": {
                "type": "string"
              },
              "alt": {
                "type": "string"
              },
              "title": {
                "type": "string"
              },
              "width": {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 1200
              }
            },
            "required": [
              "type",
              "url"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "actions"
              },
              "elements": {
                "minItems": 1,
                "maxItems": 5,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "button"
                    },
                    "actionId": {
                      "type": "string",
                      "minLength": 1
                    },
                    "text": {
                      "type": "string"
                    },
                    "style": {
                      "type": "object",
                      "properties": {
                        "tone": {
                          "type": "string",
                          "enum": [
                            "default",
                            "primary",
                            "danger"
                          ]
                        },
                        "disabled": {
                          "type": "boolean"
                        }
                      },
                      "additionalProperties": false
                    },
                    "value": {
                      "type": "string"
                    },
                    "confirm": {
                      "type": "object",
                      "properties": {
                        "title": {
                          "type": "string"
                        },
                        "text": {
                          "type": "string"
                        },
                        "confirmText": {
                          "default": "Confirm",
                          "type": "string"
                        },
                        "denyText": {
                          "default": "Cancel",
                          "type": "string"
                        },
                        "tone": {
                          "type": "string",
                          "enum": [
                            "default",
                            "danger"
                          ]
                        }
                      },
                      "required": [
                        "text",
                        "confirmText",
                        "denyText"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "required": [
                    "type",
                    "actionId",
                    "text"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "type",
              "elements"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "link-button"
              },
              "text": {
                "type": "string"
              },
              "url": {
                "type": "string"
              },
              "style": {
                "type": "object",
                "properties": {
                  "tone": {
                    "type": "string",
                    "enum": [
                      "default",
                      "primary",
                      "danger"
                    ]
                  },
                  "disabled": {
                    "type": "boolean"
                  }
                },
                "additionalProperties": false
              }
            },
            "required": [
              "type",
              "text",
              "url"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "field"
              },
              "label": {
                "type": "string"
              },
              "value": {
                "type": "string"
              },
              "short": {
                "type": "boolean"
              }
            },
            "required": [
              "type",
              "label",
              "value"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "context"
              },
              "elements": {
                "minItems": 1,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "text": {
                      "type": "string"
                    },
                    "styles": {
                      "type": "object",
                      "properties": {
                        "bold": {
                          "type": "boolean"
                        },
                        "italic": {
                          "type": "boolean"
                        },
                        "strike": {
                          "type": "boolean"
                        },
                        "code": {
                          "type": "boolean"
                        }
                      },
                      "additionalProperties": false
                    },
                    "mention": {
                      "type": "object",
                      "properties": {
                        "kind": {
                          "type": "string",
                          "enum": [
                            "user",
                            "bot",
                            "channel"
                          ]
                        },
                        "id": {
                          "type": "string"
                        },
                        "label": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "kind",
                        "id"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "required": [
                    "text"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "type",
              "elements"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "attachment"
              },
              "assetId": {
                "type": "string"
              },
              "filename": {
                "type": "string"
              },
              "contentType": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "size": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              }
            },
            "required": [
              "type",
              "assetId",
              "filename"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "link-card"
              },
              "url": {
                "type": "string"
              },
              "title": {
                "type": "string"
              },
              "description": {
                "type": "string"
              },
              "imageUrl": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "url"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "quote"
              },
              "text": {
                "type": "string"
              },
              "cite": {
                "type": "string"
              },
              "url": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "text"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "status"
              },
              "state": {
                "type": "string",
                "enum": [
                  "info",
                  "success",
                  "warning",
                  "error",
                  "loading"
                ]
              },
              "text": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "state",
              "text"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "code"
              },
              "code": {
                "type": "string"
              },
              "language": {
                "type": "string"
              },
              "filename": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "code"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "task-list"
              },
              "title": {
                "type": "string"
              },
              "tasks": {
                "minItems": 1,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "text": {
                      "type": "string"
                    },
                    "done": {
                      "type": "boolean"
                    }
                  },
                  "required": [
                    "text",
                    "done"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "type",
              "tasks"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "callout"
              },
              "tone": {
                "default": "info",
                "type": "string",
                "enum": [
                  "info",
                  "success",
                  "warning",
                  "danger"
                ]
              },
              "title": {
                "type": "string"
              },
              "text": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "tone",
              "text"
            ],
            "additionalProperties": false
          }
        ]
      }
    },
    "replyToId": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "channelId": {
      "type": "string"
    },
    "authorType": {
      "type": "string",
      "enum": [
        "user",
        "bot"
      ]
    },
    "userId": {
      "type": [
        "string",
        "null"
      ]
    },
    "botId": {
      "type": [
        "string",
        "null"
      ]
    },
    "authorName": {
      "type": "string"
    },
    "authorEmoji": {
      "type": [
        "string",
        "null"
      ]
    },
    "authorAvatarUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "externalId": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "text": {
      "type": "string"
    },
    "blocks": {
      "anyOf": [
        {
          "maxItems": 50,
          "type": "array",
          "items": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "markdown"
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "text"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "rich-text"
                  },
                  "elements": {
                    "minItems": 1,
                    "type": "array",
                    "items": {
                      "oneOf": [
                        {
                          "type": "object",
                          "properties": {
                            "type": {
                              "type": "string",
                              "const": "text"
                            },
                            "text": {
                              "type": "string"
                            }
                          },
                          "required": [
                            "type",
                            "text"
                          ],
                          "additionalProperties": false
                        },
                        {
                          "type": "object",
                          "properties": {
                            "type": {
                              "type": "string",
                              "const": "mention"
                            },
                            "kind": {
                              "type": "string",
                              "enum": [
                                "user",
                                "bot"
                              ]
                            },
                            "id": {
                              "type": "string"
                            },
                            "label": {
                              "type": "string"
                            }
                          },
                          "required": [
                            "type",
                            "kind",
                            "id",
                            "label"
                          ],
                          "additionalProperties": false
                        }
                      ]
                    }
                  }
                },
                "required": [
                  "type",
                  "elements"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "divider"
                  }
                },
                "required": [
                  "type"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "image"
                  },
                  "url": {
                    "type": "string"
                  },
                  "alt": {
                    "type": "string"
                  },
                  "title": {
                    "type": "string"
                  },
                  "width": {
                    "type": "integer",
                    "exclusiveMinimum": 0,
                    "maximum": 1200
                  }
                },
                "required": [
                  "type",
                  "url"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "actions"
                  },
                  "elements": {
                    "minItems": 1,
                    "maxItems": 5,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "button"
                        },
                        "actionId": {
                          "type": "string",
                          "minLength": 1
                        },
                        "text": {
                          "type": "string"
                        },
                        "style": {
                          "type": "object",
                          "properties": {
                            "tone": {
                              "type": "string",
                              "enum": [
                                "default",
                                "primary",
                                "danger"
                              ]
                            },
                            "disabled": {
                              "type": "boolean"
                            }
                          },
                          "additionalProperties": false
                        },
                        "value": {
                          "type": "string"
                        },
                        "confirm": {
                          "type": "object",
                          "properties": {
                            "title": {
                              "type": "string"
                            },
                            "text": {
                              "type": "string"
                            },
                            "confirmText": {
                              "default": "Confirm",
                              "type": "string"
                            },
                            "denyText": {
                              "default": "Cancel",
                              "type": "string"
                            },
                            "tone": {
                              "type": "string",
                              "enum": [
                                "default",
                                "danger"
                              ]
                            }
                          },
                          "required": [
                            "text",
                            "confirmText",
                            "denyText"
                          ],
                          "additionalProperties": false
                        }
                      },
                      "required": [
                        "type",
                        "actionId",
                        "text"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "type",
                  "elements"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "link-button"
                  },
                  "text": {
                    "type": "string"
                  },
                  "url": {
                    "type": "string"
                  },
                  "style": {
                    "type": "object",
                    "properties": {
                      "tone": {
                        "type": "string",
                        "enum": [
                          "default",
                          "primary",
                          "danger"
                        ]
                      },
                      "disabled": {
                        "type": "boolean"
                      }
                    },
                    "additionalProperties": false
                  }
                },
                "required": [
                  "type",
                  "text",
                  "url"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "field"
                  },
                  "label": {
                    "type": "string"
                  },
                  "value": {
                    "type": "string"
                  },
                  "short": {
                    "type": "boolean"
                  }
                },
                "required": [
                  "type",
                  "label",
                  "value"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "context"
                  },
                  "elements": {
                    "minItems": 1,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "text": {
                          "type": "string"
                        },
                        "styles": {
                          "type": "object",
                          "properties": {
                            "bold": {
                              "type": "boolean"
                            },
                            "italic": {
                              "type": "boolean"
                            },
                            "strike": {
                              "type": "boolean"
                            },
                            "code": {
                              "type": "boolean"
                            }
                          },
                          "additionalProperties": false
                        },
                        "mention": {
                          "type": "object",
                          "properties": {
                            "kind": {
                              "type": "string",
                              "enum": [
                                "user",
                                "bot",
                                "channel"
                              ]
                            },
                            "id": {
                              "type": "string"
                            },
                            "label": {
                              "type": "string"
                            }
                          },
                          "required": [
                            "kind",
                            "id"
                          ],
                          "additionalProperties": false
                        }
                      },
                      "required": [
                        "text"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "type",
                  "elements"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "attachment"
                  },
                  "assetId": {
                    "type": "string"
                  },
                  "filename": {
                    "type": "string"
                  },
                  "contentType": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "size": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  }
                },
                "required": [
                  "type",
                  "assetId",
                  "filename"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "link-card"
                  },
                  "url": {
                    "type": "string"
                  },
                  "title": {
                    "type": "string"
                  },
                  "description": {
                    "type": "string"
                  },
                  "imageUrl": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "url"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "quote"
                  },
                  "text": {
                    "type": "string"
                  },
                  "cite": {
                    "type": "string"
                  },
                  "url": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "text"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "status"
                  },
                  "state": {
                    "type": "string",
                    "enum": [
                      "info",
                      "success",
                      "warning",
                      "error",
                      "loading"
                    ]
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "state",
                  "text"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "code"
                  },
                  "code": {
                    "type": "string"
                  },
                  "language": {
                    "type": "string"
                  },
                  "filename": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "code"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "task-list"
                  },
                  "title": {
                    "type": "string"
                  },
                  "tasks": {
                    "minItems": 1,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "text": {
                          "type": "string"
                        },
                        "done": {
                          "type": "boolean"
                        }
                      },
                      "required": [
                        "text",
                        "done"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "type",
                  "tasks"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "callout"
                  },
                  "tone": {
                    "default": "info",
                    "type": "string",
                    "enum": [
                      "info",
                      "success",
                      "warning",
                      "danger"
                    ]
                  },
                  "title": {
                    "type": "string"
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "tone",
                  "text"
                ],
                "additionalProperties": false
              }
            ]
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "replyToId": {
      "type": [
        "string",
        "null"
      ]
    },
    "replyTo": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "id": {
              "type": "string"
            },
            "authorName": {
              "type": "string"
            },
            "snippet": {
              "type": "string"
            }
          },
          "required": [
            "id",
            "authorName",
            "snippet"
          ],
          "additionalProperties": false
        },
        {
          "type": "null"
        }
      ]
    },
    "editedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "deletedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "reactions": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "emoji": {
            "type": "string"
          },
          "count": {
            "type": "number"
          },
          "mine": {
            "type": "boolean"
          }
        },
        "required": [
          "emoji",
          "count",
          "mine"
        ],
        "additionalProperties": false
      }
    },
    "pinned": {
      "type": "boolean"
    },
    "saved": {
      "type": "boolean"
    }
  },
  "required": [
    "id",
    "channelId",
    "authorType",
    "userId",
    "botId",
    "authorName",
    "authorEmoji",
    "authorAvatarUrl",
    "externalId",
    "sourceUrl",
    "text",
    "blocks",
    "replyToId",
    "replyTo",
    "editedAt",
    "deletedAt",
    "createdAt",
    "reactions",
    "pinned",
    "saved"
  ],
  "additionalProperties": false
}
```

### `PATCH /messages/:id` — editMessage

Edits your own message (text and/or blocks). Sets editedAt.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "text": {
      "type": "string"
    },
    "blocks": {
      "maxItems": 50,
      "type": "array",
      "items": {
        "oneOf": [
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "markdown"
              },
              "text": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "text"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "rich-text"
              },
              "elements": {
                "minItems": 1,
                "type": "array",
                "items": {
                  "oneOf": [
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "text"
                        },
                        "text": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "text"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "mention"
                        },
                        "kind": {
                          "type": "string",
                          "enum": [
                            "user",
                            "bot"
                          ]
                        },
                        "id": {
                          "type": "string"
                        },
                        "label": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "kind",
                        "id",
                        "label"
                      ],
                      "additionalProperties": false
                    }
                  ]
                }
              }
            },
            "required": [
              "type",
              "elements"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "divider"
              }
            },
            "required": [
              "type"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "image"
              },
              "url": {
                "type": "string"
              },
              "alt": {
                "type": "string"
              },
              "title": {
                "type": "string"
              },
              "width": {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 1200
              }
            },
            "required": [
              "type",
              "url"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "actions"
              },
              "elements": {
                "minItems": 1,
                "maxItems": 5,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "button"
                    },
                    "actionId": {
                      "type": "string",
                      "minLength": 1
                    },
                    "text": {
                      "type": "string"
                    },
                    "style": {
                      "type": "object",
                      "properties": {
                        "tone": {
                          "type": "string",
                          "enum": [
                            "default",
                            "primary",
                            "danger"
                          ]
                        },
                        "disabled": {
                          "type": "boolean"
                        }
                      },
                      "additionalProperties": false
                    },
                    "value": {
                      "type": "string"
                    },
                    "confirm": {
                      "type": "object",
                      "properties": {
                        "title": {
                          "type": "string"
                        },
                        "text": {
                          "type": "string"
                        },
                        "confirmText": {
                          "default": "Confirm",
                          "type": "string"
                        },
                        "denyText": {
                          "default": "Cancel",
                          "type": "string"
                        },
                        "tone": {
                          "type": "string",
                          "enum": [
                            "default",
                            "danger"
                          ]
                        }
                      },
                      "required": [
                        "text",
                        "confirmText",
                        "denyText"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "required": [
                    "type",
                    "actionId",
                    "text"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "type",
              "elements"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "link-button"
              },
              "text": {
                "type": "string"
              },
              "url": {
                "type": "string"
              },
              "style": {
                "type": "object",
                "properties": {
                  "tone": {
                    "type": "string",
                    "enum": [
                      "default",
                      "primary",
                      "danger"
                    ]
                  },
                  "disabled": {
                    "type": "boolean"
                  }
                },
                "additionalProperties": false
              }
            },
            "required": [
              "type",
              "text",
              "url"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "field"
              },
              "label": {
                "type": "string"
              },
              "value": {
                "type": "string"
              },
              "short": {
                "type": "boolean"
              }
            },
            "required": [
              "type",
              "label",
              "value"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "context"
              },
              "elements": {
                "minItems": 1,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "text": {
                      "type": "string"
                    },
                    "styles": {
                      "type": "object",
                      "properties": {
                        "bold": {
                          "type": "boolean"
                        },
                        "italic": {
                          "type": "boolean"
                        },
                        "strike": {
                          "type": "boolean"
                        },
                        "code": {
                          "type": "boolean"
                        }
                      },
                      "additionalProperties": false
                    },
                    "mention": {
                      "type": "object",
                      "properties": {
                        "kind": {
                          "type": "string",
                          "enum": [
                            "user",
                            "bot",
                            "channel"
                          ]
                        },
                        "id": {
                          "type": "string"
                        },
                        "label": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "kind",
                        "id"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "required": [
                    "text"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "type",
              "elements"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "attachment"
              },
              "assetId": {
                "type": "string"
              },
              "filename": {
                "type": "string"
              },
              "contentType": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "size": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              }
            },
            "required": [
              "type",
              "assetId",
              "filename"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "link-card"
              },
              "url": {
                "type": "string"
              },
              "title": {
                "type": "string"
              },
              "description": {
                "type": "string"
              },
              "imageUrl": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "url"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "quote"
              },
              "text": {
                "type": "string"
              },
              "cite": {
                "type": "string"
              },
              "url": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "text"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "status"
              },
              "state": {
                "type": "string",
                "enum": [
                  "info",
                  "success",
                  "warning",
                  "error",
                  "loading"
                ]
              },
              "text": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "state",
              "text"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "code"
              },
              "code": {
                "type": "string"
              },
              "language": {
                "type": "string"
              },
              "filename": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "code"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "task-list"
              },
              "title": {
                "type": "string"
              },
              "tasks": {
                "minItems": 1,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "text": {
                      "type": "string"
                    },
                    "done": {
                      "type": "boolean"
                    }
                  },
                  "required": [
                    "text",
                    "done"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "type",
              "tasks"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "callout"
              },
              "tone": {
                "default": "info",
                "type": "string",
                "enum": [
                  "info",
                  "success",
                  "warning",
                  "danger"
                ]
              },
              "title": {
                "type": "string"
              },
              "text": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "tone",
              "text"
            ],
            "additionalProperties": false
          }
        ]
      }
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "channelId": {
      "type": "string"
    },
    "authorType": {
      "type": "string",
      "enum": [
        "user",
        "bot"
      ]
    },
    "userId": {
      "type": [
        "string",
        "null"
      ]
    },
    "botId": {
      "type": [
        "string",
        "null"
      ]
    },
    "authorName": {
      "type": "string"
    },
    "authorEmoji": {
      "type": [
        "string",
        "null"
      ]
    },
    "authorAvatarUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "externalId": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "text": {
      "type": "string"
    },
    "blocks": {
      "anyOf": [
        {
          "maxItems": 50,
          "type": "array",
          "items": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "markdown"
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "text"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "rich-text"
                  },
                  "elements": {
                    "minItems": 1,
                    "type": "array",
                    "items": {
                      "oneOf": [
                        {
                          "type": "object",
                          "properties": {
                            "type": {
                              "type": "string",
                              "const": "text"
                            },
                            "text": {
                              "type": "string"
                            }
                          },
                          "required": [
                            "type",
                            "text"
                          ],
                          "additionalProperties": false
                        },
                        {
                          "type": "object",
                          "properties": {
                            "type": {
                              "type": "string",
                              "const": "mention"
                            },
                            "kind": {
                              "type": "string",
                              "enum": [
                                "user",
                                "bot"
                              ]
                            },
                            "id": {
                              "type": "string"
                            },
                            "label": {
                              "type": "string"
                            }
                          },
                          "required": [
                            "type",
                            "kind",
                            "id",
                            "label"
                          ],
                          "additionalProperties": false
                        }
                      ]
                    }
                  }
                },
                "required": [
                  "type",
                  "elements"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "divider"
                  }
                },
                "required": [
                  "type"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "image"
                  },
                  "url": {
                    "type": "string"
                  },
                  "alt": {
                    "type": "string"
                  },
                  "title": {
                    "type": "string"
                  },
                  "width": {
                    "type": "integer",
                    "exclusiveMinimum": 0,
                    "maximum": 1200
                  }
                },
                "required": [
                  "type",
                  "url"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "actions"
                  },
                  "elements": {
                    "minItems": 1,
                    "maxItems": 5,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "button"
                        },
                        "actionId": {
                          "type": "string",
                          "minLength": 1
                        },
                        "text": {
                          "type": "string"
                        },
                        "style": {
                          "type": "object",
                          "properties": {
                            "tone": {
                              "type": "string",
                              "enum": [
                                "default",
                                "primary",
                                "danger"
                              ]
                            },
                            "disabled": {
                              "type": "boolean"
                            }
                          },
                          "additionalProperties": false
                        },
                        "value": {
                          "type": "string"
                        },
                        "confirm": {
                          "type": "object",
                          "properties": {
                            "title": {
                              "type": "string"
                            },
                            "text": {
                              "type": "string"
                            },
                            "confirmText": {
                              "default": "Confirm",
                              "type": "string"
                            },
                            "denyText": {
                              "default": "Cancel",
                              "type": "string"
                            },
                            "tone": {
                              "type": "string",
                              "enum": [
                                "default",
                                "danger"
                              ]
                            }
                          },
                          "required": [
                            "text",
                            "confirmText",
                            "denyText"
                          ],
                          "additionalProperties": false
                        }
                      },
                      "required": [
                        "type",
                        "actionId",
                        "text"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "type",
                  "elements"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "link-button"
                  },
                  "text": {
                    "type": "string"
                  },
                  "url": {
                    "type": "string"
                  },
                  "style": {
                    "type": "object",
                    "properties": {
                      "tone": {
                        "type": "string",
                        "enum": [
                          "default",
                          "primary",
                          "danger"
                        ]
                      },
                      "disabled": {
                        "type": "boolean"
                      }
                    },
                    "additionalProperties": false
                  }
                },
                "required": [
                  "type",
                  "text",
                  "url"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "field"
                  },
                  "label": {
                    "type": "string"
                  },
                  "value": {
                    "type": "string"
                  },
                  "short": {
                    "type": "boolean"
                  }
                },
                "required": [
                  "type",
                  "label",
                  "value"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "context"
                  },
                  "elements": {
                    "minItems": 1,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "text": {
                          "type": "string"
                        },
                        "styles": {
                          "type": "object",
                          "properties": {
                            "bold": {
                              "type": "boolean"
                            },
                            "italic": {
                              "type": "boolean"
                            },
                            "strike": {
                              "type": "boolean"
                            },
                            "code": {
                              "type": "boolean"
                            }
                          },
                          "additionalProperties": false
                        },
                        "mention": {
                          "type": "object",
                          "properties": {
                            "kind": {
                              "type": "string",
                              "enum": [
                                "user",
                                "bot",
                                "channel"
                              ]
                            },
                            "id": {
                              "type": "string"
                            },
                            "label": {
                              "type": "string"
                            }
                          },
                          "required": [
                            "kind",
                            "id"
                          ],
                          "additionalProperties": false
                        }
                      },
                      "required": [
                        "text"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "type",
                  "elements"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "attachment"
                  },
                  "assetId": {
                    "type": "string"
                  },
                  "filename": {
                    "type": "string"
                  },
                  "contentType": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "size": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  }
                },
                "required": [
                  "type",
                  "assetId",
                  "filename"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "link-card"
                  },
                  "url": {
                    "type": "string"
                  },
                  "title": {
                    "type": "string"
                  },
                  "description": {
                    "type": "string"
                  },
                  "imageUrl": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "url"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "quote"
                  },
                  "text": {
                    "type": "string"
                  },
                  "cite": {
                    "type": "string"
                  },
                  "url": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "text"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "status"
                  },
                  "state": {
                    "type": "string",
                    "enum": [
                      "info",
                      "success",
                      "warning",
                      "error",
                      "loading"
                    ]
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "state",
                  "text"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "code"
                  },
                  "code": {
                    "type": "string"
                  },
                  "language": {
                    "type": "string"
                  },
                  "filename": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "code"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "task-list"
                  },
                  "title": {
                    "type": "string"
                  },
                  "tasks": {
                    "minItems": 1,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "text": {
                          "type": "string"
                        },
                        "done": {
                          "type": "boolean"
                        }
                      },
                      "required": [
                        "text",
                        "done"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "type",
                  "tasks"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "callout"
                  },
                  "tone": {
                    "default": "info",
                    "type": "string",
                    "enum": [
                      "info",
                      "success",
                      "warning",
                      "danger"
                    ]
                  },
                  "title": {
                    "type": "string"
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "tone",
                  "text"
                ],
                "additionalProperties": false
              }
            ]
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "replyToId": {
      "type": [
        "string",
        "null"
      ]
    },
    "replyTo": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "id": {
              "type": "string"
            },
            "authorName": {
              "type": "string"
            },
            "snippet": {
              "type": "string"
            }
          },
          "required": [
            "id",
            "authorName",
            "snippet"
          ],
          "additionalProperties": false
        },
        {
          "type": "null"
        }
      ]
    },
    "editedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "deletedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "reactions": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "emoji": {
            "type": "string"
          },
          "count": {
            "type": "number"
          },
          "mine": {
            "type": "boolean"
          }
        },
        "required": [
          "emoji",
          "count",
          "mine"
        ],
        "additionalProperties": false
      }
    },
    "pinned": {
      "type": "boolean"
    },
    "saved": {
      "type": "boolean"
    }
  },
  "required": [
    "id",
    "channelId",
    "authorType",
    "userId",
    "botId",
    "authorName",
    "authorEmoji",
    "authorAvatarUrl",
    "externalId",
    "sourceUrl",
    "text",
    "blocks",
    "replyToId",
    "replyTo",
    "editedAt",
    "deletedAt",
    "createdAt",
    "reactions",
    "pinned",
    "saved"
  ],
  "additionalProperties": false
}
```

### `DELETE /messages/:id` — deleteMessage

Soft-deletes your own message (text/blocks cleared, tombstone kept for reply integrity).

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `POST /messages/:id/reactions` — toggleReaction

Toggles the caller's emoji reaction on a message; returns the full reaction summary.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "emoji": {
      "type": "string",
      "minLength": 1
    }
  },
  "required": [
    "id",
    "emoji"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "reactions": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "emoji": {
            "type": "string"
          },
          "count": {
            "type": "number"
          },
          "mine": {
            "type": "boolean"
          }
        },
        "required": [
          "emoji",
          "count",
          "mine"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "reactions"
  ],
  "additionalProperties": false
}
```

### `POST /messages/:id/actions/:actionId` — invokeMessageAction

Invokes a button on a bot-authored composed message. The click is persisted to that bot's durable action inbox and broadcast as twochat.message.action, so agents can process it online or later.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "actionId": {
      "type": "string"
    },
    "value": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "actionId"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "messageId": {
      "type": "string"
    },
    "channelId": {
      "type": "string"
    },
    "botId": {
      "type": "string"
    },
    "actionId": {
      "type": "string"
    },
    "value": {
      "type": [
        "string",
        "null"
      ]
    },
    "userId": {
      "type": "string"
    },
    "acknowledgedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "messageId",
    "channelId",
    "botId",
    "actionId",
    "value",
    "userId",
    "acknowledgedAt",
    "createdAt"
  ],
  "additionalProperties": false
}
```

### `POST /messages/:id/pin` — togglePin

Pins/unpins a message in its channel.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "pinned": {
      "type": "boolean"
    }
  },
  "required": [
    "pinned"
  ],
  "additionalProperties": false
}
```

### `POST /messages/:id/save` — toggleSaved

Adds/removes a message from the caller's saved-for-later list.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "saved": {
      "type": "boolean"
    }
  },
  "required": [
    "saved"
  ],
  "additionalProperties": false
}
```

### `GET /channels/:id/pins` — listPins

Pinned messages of a channel, newest pin first.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "channelId": {
        "type": "string"
      },
      "authorType": {
        "type": "string",
        "enum": [
          "user",
          "bot"
        ]
      },
      "userId": {
        "type": [
          "string",
          "null"
        ]
      },
      "botId": {
        "type": [
          "string",
          "null"
        ]
      },
      "authorName": {
        "type": "string"
      },
      "authorEmoji": {
        "type": [
          "string",
          "null"
        ]
      },
      "authorAvatarUrl": {
        "type": [
          "string",
          "null"
        ]
      },
      "externalId": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourceUrl": {
        "type": [
          "string",
          "null"
        ]
      },
      "text": {
        "type": "string"
      },
      "blocks": {
        "anyOf": [
          {
            "maxItems": 50,
            "type": "array",
            "items": {
              "oneOf": [
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "markdown"
                    },
                    "text": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "text"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "rich-text"
                    },
                    "elements": {
                      "minItems": 1,
                      "type": "array",
                      "items": {
                        "oneOf": [
                          {
                            "type": "object",
                            "properties": {
                              "type": {
                                "type": "string",
                                "const": "text"
                              },
                              "text": {
                                "type": "string"
                              }
                            },
                            "required": [
                              "type",
                              "text"
                            ],
                            "additionalProperties": false
                          },
                          {
                            "type": "object",
                            "properties": {
                              "type": {
                                "type": "string",
                                "const": "mention"
                              },
                              "kind": {
                                "type": "string",
                                "enum": [
                                  "user",
                                  "bot"
                                ]
                              },
                              "id": {
                                "type": "string"
                              },
                              "label": {
                                "type": "string"
                              }
                            },
                            "required": [
                              "type",
                              "kind",
                              "id",
                              "label"
                            ],
                            "additionalProperties": false
                          }
                        ]
                      }
                    }
                  },
                  "required": [
                    "type",
                    "elements"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "divider"
                    }
                  },
                  "required": [
                    "type"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "image"
                    },
                    "url": {
                      "type": "string"
                    },
                    "alt": {
                      "type": "string"
                    },
                    "title": {
                      "type": "string"
                    },
                    "width": {
                      "type": "integer",
                      "exclusiveMinimum": 0,
                      "maximum": 1200
                    }
                  },
                  "required": [
                    "type",
                    "url"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "actions"
                    },
                    "elements": {
                      "minItems": 1,
                      "maxItems": 5,
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "type": {
                            "type": "string",
                            "const": "button"
                          },
                          "actionId": {
                            "type": "string",
                            "minLength": 1
                          },
                          "text": {
                            "type": "string"
                          },
                          "style": {
                            "type": "object",
                            "properties": {
                              "tone": {
                                "type": "string",
                                "enum": [
                                  "default",
                                  "primary",
                                  "danger"
                                ]
                              },
                              "disabled": {
                                "type": "boolean"
                              }
                            },
                            "additionalProperties": false
                          },
                          "value": {
                            "type": "string"
                          },
                          "confirm": {
                            "type": "object",
                            "properties": {
                              "title": {
                                "type": "string"
                              },
                              "text": {
                                "type": "string"
                              },
                              "confirmText": {
                                "default": "Confirm",
                                "type": "string"
                              },
                              "denyText": {
                                "default": "Cancel",
                                "type": "string"
                              },
                              "tone": {
                                "type": "string",
                                "enum": [
                                  "default",
                                  "danger"
                                ]
                              }
                            },
                            "required": [
                              "text",
                              "confirmText",
                              "denyText"
                            ],
                            "additionalProperties": false
                          }
                        },
                        "required": [
                          "type",
                          "actionId",
                          "text"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "type",
                    "elements"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "link-button"
                    },
                    "text": {
                      "type": "string"
                    },
                    "url": {
                      "type": "string"
                    },
                    "style": {
                      "type": "object",
                      "properties": {
                        "tone": {
                          "type": "string",
                          "enum": [
                            "default",
                            "primary",
                            "danger"
                          ]
                        },
                        "disabled": {
                          "type": "boolean"
                        }
                      },
                      "additionalProperties": false
                    }
                  },
                  "required": [
                    "type",
                    "text",
                    "url"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "field"
                    },
                    "label": {
                      "type": "string"
                    },
                    "value": {
                      "type": "string"
                    },
                    "short": {
                      "type": "boolean"
                    }
                  },
                  "required": [
                    "type",
                    "label",
                    "value"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "context"
                    },
                    "elements": {
                      "minItems": 1,
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "text": {
                            "type": "string"
                          },
                          "styles": {
                            "type": "object",
                            "properties": {
                              "bold": {
                                "type": "boolean"
                              },
                              "italic": {
                                "type": "boolean"
                              },
                              "strike": {
                                "type": "boolean"
                              },
                              "code": {
                                "type": "boolean"
                              }
                            },
                            "additionalProperties": false
                          },
                          "mention": {
                            "type": "object",
                            "properties": {
                              "kind": {
                                "type": "string",
                                "enum": [
                                  "user",
                                  "bot",
                                  "channel"
                                ]
                              },
                              "id": {
                                "type": "string"
                              },
                              "label": {
                                "type": "string"
                              }
                            },
                            "required": [
                              "kind",
                              "id"
                            ],
                            "additionalProperties": false
                          }
                        },
                        "required": [
                          "text"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "type",
                    "elements"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "attachment"
                    },
                    "assetId": {
                      "type": "string"
                    },
                    "filename": {
                      "type": "string"
                    },
                    "contentType": {
                      "type": [
                        "string",
                        "null"
                      ]
                    },
                    "size": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 9007199254740991
                    }
                  },
                  "required": [
                    "type",
                    "assetId",
                    "filename"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "link-card"
                    },
                    "url": {
                      "type": "string"
                    },
                    "title": {
                      "type": "string"
                    },
                    "description": {
                      "type": "string"
                    },
                    "imageUrl": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "url"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "quote"
                    },
                    "text": {
                      "type": "string"
                    },
                    "cite": {
                      "type": "string"
                    },
                    "url": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "text"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "status"
                    },
                    "state": {
                      "type": "string",
                      "enum": [
                        "info",
                        "success",
                        "warning",
                        "error",
                        "loading"
                      ]
                    },
                    "text": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "state",
                    "text"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "code"
                    },
                    "code": {
                      "type": "string"
                    },
                    "language": {
                      "type": "string"
                    },
                    "filename": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "code"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "task-list"
                    },
                    "title": {
                      "type": "string"
                    },
                    "tasks": {
                      "minItems": 1,
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "text": {
                            "type": "string"
                          },
                          "done": {
                            "type": "boolean"
                          }
                        },
                        "required": [
                          "text",
                          "done"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "type",
                    "tasks"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "callout"
                    },
                    "tone": {
                      "default": "info",
                      "type": "string",
                      "enum": [
                        "info",
                        "success",
                        "warning",
                        "danger"
                      ]
                    },
                    "title": {
                      "type": "string"
                    },
                    "text": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "tone",
                    "text"
                  ],
                  "additionalProperties": false
                }
              ]
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "replyToId": {
        "type": [
          "string",
          "null"
        ]
      },
      "replyTo": {
        "anyOf": [
          {
            "type": "object",
            "properties": {
              "id": {
                "type": "string"
              },
              "authorName": {
                "type": "string"
              },
              "snippet": {
                "type": "string"
              }
            },
            "required": [
              "id",
              "authorName",
              "snippet"
            ],
            "additionalProperties": false
          },
          {
            "type": "null"
          }
        ]
      },
      "editedAt": {
        "type": [
          "string",
          "null"
        ]
      },
      "deletedAt": {
        "type": [
          "string",
          "null"
        ]
      },
      "createdAt": {
        "type": "string"
      },
      "reactions": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "emoji": {
              "type": "string"
            },
            "count": {
              "type": "number"
            },
            "mine": {
              "type": "boolean"
            }
          },
          "required": [
            "emoji",
            "count",
            "mine"
          ],
          "additionalProperties": false
        }
      },
      "pinned": {
        "type": "boolean"
      },
      "saved": {
        "type": "boolean"
      }
    },
    "required": [
      "id",
      "channelId",
      "authorType",
      "userId",
      "botId",
      "authorName",
      "authorEmoji",
      "authorAvatarUrl",
      "externalId",
      "sourceUrl",
      "text",
      "blocks",
      "replyToId",
      "replyTo",
      "editedAt",
      "deletedAt",
      "createdAt",
      "reactions",
      "pinned",
      "saved"
    ],
    "additionalProperties": false
  }
}
```

### `GET /saved` — listSaved

Everything the caller saved, across channels.

- **Auth**: `session`

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "channelId": {
        "type": "string"
      },
      "authorType": {
        "type": "string",
        "enum": [
          "user",
          "bot"
        ]
      },
      "userId": {
        "type": [
          "string",
          "null"
        ]
      },
      "botId": {
        "type": [
          "string",
          "null"
        ]
      },
      "authorName": {
        "type": "string"
      },
      "authorEmoji": {
        "type": [
          "string",
          "null"
        ]
      },
      "authorAvatarUrl": {
        "type": [
          "string",
          "null"
        ]
      },
      "externalId": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourceUrl": {
        "type": [
          "string",
          "null"
        ]
      },
      "text": {
        "type": "string"
      },
      "blocks": {
        "anyOf": [
          {
            "maxItems": 50,
            "type": "array",
            "items": {
              "oneOf": [
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "markdown"
                    },
                    "text": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "text"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "rich-text"
                    },
                    "elements": {
                      "minItems": 1,
                      "type": "array",
                      "items": {
                        "oneOf": [
                          {
                            "type": "object",
                            "properties": {
                              "type": {
                                "type": "string",
                                "const": "text"
                              },
                              "text": {
                                "type": "string"
                              }
                            },
                            "required": [
                              "type",
                              "text"
                            ],
                            "additionalProperties": false
                          },
                          {
                            "type": "object",
                            "properties": {
                              "type": {
                                "type": "string",
                                "const": "mention"
                              },
                              "kind": {
                                "type": "string",
                                "enum": [
                                  "user",
                                  "bot"
                                ]
                              },
                              "id": {
                                "type": "string"
                              },
                              "label": {
                                "type": "string"
                              }
                            },
                            "required": [
                              "type",
                              "kind",
                              "id",
                              "label"
                            ],
                            "additionalProperties": false
                          }
                        ]
                      }
                    }
                  },
                  "required": [
                    "type",
                    "elements"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "divider"
                    }
                  },
                  "required": [
                    "type"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "image"
                    },
                    "url": {
                      "type": "string"
                    },
                    "alt": {
                      "type": "string"
                    },
                    "title": {
                      "type": "string"
                    },
                    "width": {
                      "type": "integer",
                      "exclusiveMinimum": 0,
                      "maximum": 1200
                    }
                  },
                  "required": [
                    "type",
                    "url"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "actions"
                    },
                    "elements": {
                      "minItems": 1,
                      "maxItems": 5,
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "type": {
                            "type": "string",
                            "const": "button"
                          },
                          "actionId": {
                            "type": "string",
                            "minLength": 1
                          },
                          "text": {
                            "type": "string"
                          },
                          "style": {
                            "type": "object",
                            "properties": {
                              "tone": {
                                "type": "string",
                                "enum": [
                                  "default",
                                  "primary",
                                  "danger"
                                ]
                              },
                              "disabled": {
                                "type": "boolean"
                              }
                            },
                            "additionalProperties": false
                          },
                          "value": {
                            "type": "string"
                          },
                          "confirm": {
                            "type": "object",
                            "properties": {
                              "title": {
                                "type": "string"
                              },
                              "text": {
                                "type": "string"
                              },
                              "confirmText": {
                                "default": "Confirm",
                                "type": "string"
                              },
                              "denyText": {
                                "default": "Cancel",
                                "type": "string"
                              },
                              "tone": {
                                "type": "string",
                                "enum": [
                                  "default",
                                  "danger"
                                ]
                              }
                            },
                            "required": [
                              "text",
                              "confirmText",
                              "denyText"
                            ],
                            "additionalProperties": false
                          }
                        },
                        "required": [
                          "type",
                          "actionId",
                          "text"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "type",
                    "elements"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "link-button"
                    },
                    "text": {
                      "type": "string"
                    },
                    "url": {
                      "type": "string"
                    },
                    "style": {
                      "type": "object",
                      "properties": {
                        "tone": {
                          "type": "string",
                          "enum": [
                            "default",
                            "primary",
                            "danger"
                          ]
                        },
                        "disabled": {
                          "type": "boolean"
                        }
                      },
                      "additionalProperties": false
                    }
                  },
                  "required": [
                    "type",
                    "text",
                    "url"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "field"
                    },
                    "label": {
                      "type": "string"
                    },
                    "value": {
                      "type": "string"
                    },
                    "short": {
                      "type": "boolean"
                    }
                  },
                  "required": [
                    "type",
                    "label",
                    "value"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "context"
                    },
                    "elements": {
                      "minItems": 1,
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "text": {
                            "type": "string"
                          },
                          "styles": {
                            "type": "object",
                            "properties": {
                              "bold": {
                                "type": "boolean"
                              },
                              "italic": {
                                "type": "boolean"
                              },
                              "strike": {
                                "type": "boolean"
                              },
                              "code": {
                                "type": "boolean"
                              }
                            },
                            "additionalProperties": false
                          },
                          "mention": {
                            "type": "object",
                            "properties": {
                              "kind": {
                                "type": "string",
                                "enum": [
                                  "user",
                                  "bot",
                                  "channel"
                                ]
                              },
                              "id": {
                                "type": "string"
                              },
                              "label": {
                                "type": "string"
                              }
                            },
                            "required": [
                              "kind",
                              "id"
                            ],
                            "additionalProperties": false
                          }
                        },
                        "required": [
                          "text"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "type",
                    "elements"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "attachment"
                    },
                    "assetId": {
                      "type": "string"
                    },
                    "filename": {
                      "type": "string"
                    },
                    "contentType": {
                      "type": [
                        "string",
                        "null"
                      ]
                    },
                    "size": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 9007199254740991
                    }
                  },
                  "required": [
                    "type",
                    "assetId",
                    "filename"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "link-card"
                    },
                    "url": {
                      "type": "string"
                    },
                    "title": {
                      "type": "string"
                    },
                    "description": {
                      "type": "string"
                    },
                    "imageUrl": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "url"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "quote"
                    },
                    "text": {
                      "type": "string"
                    },
                    "cite": {
                      "type": "string"
                    },
                    "url": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "text"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "status"
                    },
                    "state": {
                      "type": "string",
                      "enum": [
                        "info",
                        "success",
                        "warning",
                        "error",
                        "loading"
                      ]
                    },
                    "text": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "state",
                    "text"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "code"
                    },
                    "code": {
                      "type": "string"
                    },
                    "language": {
                      "type": "string"
                    },
                    "filename": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "code"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "task-list"
                    },
                    "title": {
                      "type": "string"
                    },
                    "tasks": {
                      "minItems": 1,
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "text": {
                            "type": "string"
                          },
                          "done": {
                            "type": "boolean"
                          }
                        },
                        "required": [
                          "text",
                          "done"
                        ],
                        "additionalProperties": false
                      }
                    }
                  },
                  "required": [
                    "type",
                    "tasks"
                  ],
                  "additionalProperties": false
                },
                {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "callout"
                    },
                    "tone": {
                      "default": "info",
                      "type": "string",
                      "enum": [
                        "info",
                        "success",
                        "warning",
                        "danger"
                      ]
                    },
                    "title": {
                      "type": "string"
                    },
                    "text": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "type",
                    "tone",
                    "text"
                  ],
                  "additionalProperties": false
                }
              ]
            }
          },
          {
            "type": "null"
          }
        ]
      },
      "replyToId": {
        "type": [
          "string",
          "null"
        ]
      },
      "replyTo": {
        "anyOf": [
          {
            "type": "object",
            "properties": {
              "id": {
                "type": "string"
              },
              "authorName": {
                "type": "string"
              },
              "snippet": {
                "type": "string"
              }
            },
            "required": [
              "id",
              "authorName",
              "snippet"
            ],
            "additionalProperties": false
          },
          {
            "type": "null"
          }
        ]
      },
      "editedAt": {
        "type": [
          "string",
          "null"
        ]
      },
      "deletedAt": {
        "type": [
          "string",
          "null"
        ]
      },
      "createdAt": {
        "type": "string"
      },
      "reactions": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "emoji": {
              "type": "string"
            },
            "count": {
              "type": "number"
            },
            "mine": {
              "type": "boolean"
            }
          },
          "required": [
            "emoji",
            "count",
            "mine"
          ],
          "additionalProperties": false
        }
      },
      "pinned": {
        "type": "boolean"
      },
      "saved": {
        "type": "boolean"
      }
    },
    "required": [
      "id",
      "channelId",
      "authorType",
      "userId",
      "botId",
      "authorName",
      "authorEmoji",
      "authorAvatarUrl",
      "externalId",
      "sourceUrl",
      "text",
      "blocks",
      "replyToId",
      "replyTo",
      "editedAt",
      "deletedAt",
      "createdAt",
      "reactions",
      "pinned",
      "saved"
    ],
    "additionalProperties": false
  }
}
```

### `GET /drafts/:channelId` — getDraft

The caller's unsent draft text for a channel (empty string when none).

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "channelId": {
      "type": "string"
    }
  },
  "required": [
    "channelId"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "text": {
      "type": "string"
    }
  },
  "required": [
    "text"
  ],
  "additionalProperties": false
}
```

### `PUT /drafts/:channelId` — saveDraft

Persists the caller's draft for a channel (survives reloads/tab switches).

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "channelId": {
      "type": "string"
    },
    "text": {
      "type": "string"
    }
  },
  "required": [
    "channelId",
    "text"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `POST /channels/:id/read` — markRead

Advances the caller's read cursor for a channel (also arrives over WS as a `read` frame).

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "messageId": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `POST /channels/:id/assets` — uploadAssets

Multipart upload of one or more files into a channel. Stored via the storage adapter (TwoDrive S3 stub / local fs today). Returns asset payloads to embed as attachment blocks.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "assets": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "channelId": {
            "type": [
              "string",
              "null"
            ]
          },
          "filename": {
            "type": "string"
          },
          "contentType": {
            "type": [
              "string",
              "null"
            ]
          },
          "size": {
            "type": "number"
          },
          "createdAt": {
            "type": "string"
          }
        },
        "required": [
          "id",
          "channelId",
          "filename",
          "contentType",
          "size",
          "createdAt"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "assets"
  ],
  "additionalProperties": false
}
```

### `GET /assets/:id` — getAsset

Streams an attachment's bytes (auth-checked; blobs are never publicly addressed).

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#"
}
```

### `GET /channels/:id/assets` — listAssets

Files shared in a channel.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "channelId": {
        "type": [
          "string",
          "null"
        ]
      },
      "filename": {
        "type": "string"
      },
      "contentType": {
        "type": [
          "string",
          "null"
        ]
      },
      "size": {
        "type": "number"
      },
      "createdAt": {
        "type": "string"
      }
    },
    "required": [
      "id",
      "channelId",
      "filename",
      "contentType",
      "size",
      "createdAt"
    ],
    "additionalProperties": false
  }
}
```

### `GET /bots` — listBots

Agent/bot participants of the workspace (name, avatar emoji, kind).

- **Auth**: `session-or-apiKey`

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "name": {
        "type": "string"
      },
      "kind": {
        "type": "string"
      },
      "avatarEmoji": {
        "type": [
          "string",
          "null"
        ]
      },
      "description": {
        "type": [
          "string",
          "null"
        ]
      },
      "createdAt": {
        "type": "string"
      }
    },
    "required": [
      "id",
      "name",
      "kind",
      "avatarEmoji",
      "description",
      "createdAt"
    ],
    "additionalProperties": false
  }
}
```

### `POST /bots` — createBot

Registers a bot participant. `apiKeyId` binds a workspace API key (from TwoDB control plane) so the agent can post via /bots/webhook.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1
    },
    "kind": {
      "type": "string"
    },
    "apiKeyId": {
      "type": "string"
    },
    "avatarEmoji": {
      "type": "string"
    },
    "description": {
      "type": "string"
    }
  },
  "required": [
    "name"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "kind": {
      "type": "string"
    },
    "avatarEmoji": {
      "type": [
        "string",
        "null"
      ]
    },
    "description": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "name",
    "kind",
    "avatarEmoji",
    "description",
    "createdAt"
  ],
  "additionalProperties": false
}
```

### `POST /bots/webhook` — botWebhook

THE agent participation endpoint. Auth = workspace API key bound to a bot. Posts a composed message (blocks or text) into `channelId`/`channelName`, auto-joins the bot to the channel, fans out over WS and notifies mentioned users — identical treatment to human messages. This is how agents become chat citizens: they read via listMessages and reply via this.

- **Auth**: `apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "channelId": {
      "type": "string"
    },
    "channelName": {
      "type": "string"
    },
    "text": {
      "type": "string"
    },
    "blocks": {
      "maxItems": 50,
      "type": "array",
      "items": {
        "oneOf": [
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "markdown"
              },
              "text": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "text"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "rich-text"
              },
              "elements": {
                "minItems": 1,
                "type": "array",
                "items": {
                  "oneOf": [
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "text"
                        },
                        "text": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "text"
                      ],
                      "additionalProperties": false
                    },
                    {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "mention"
                        },
                        "kind": {
                          "type": "string",
                          "enum": [
                            "user",
                            "bot"
                          ]
                        },
                        "id": {
                          "type": "string"
                        },
                        "label": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "type",
                        "kind",
                        "id",
                        "label"
                      ],
                      "additionalProperties": false
                    }
                  ]
                }
              }
            },
            "required": [
              "type",
              "elements"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "divider"
              }
            },
            "required": [
              "type"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "image"
              },
              "url": {
                "type": "string"
              },
              "alt": {
                "type": "string"
              },
              "title": {
                "type": "string"
              },
              "width": {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 1200
              }
            },
            "required": [
              "type",
              "url"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "actions"
              },
              "elements": {
                "minItems": 1,
                "maxItems": 5,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "type": {
                      "type": "string",
                      "const": "button"
                    },
                    "actionId": {
                      "type": "string",
                      "minLength": 1
                    },
                    "text": {
                      "type": "string"
                    },
                    "style": {
                      "type": "object",
                      "properties": {
                        "tone": {
                          "type": "string",
                          "enum": [
                            "default",
                            "primary",
                            "danger"
                          ]
                        },
                        "disabled": {
                          "type": "boolean"
                        }
                      },
                      "additionalProperties": false
                    },
                    "value": {
                      "type": "string"
                    },
                    "confirm": {
                      "type": "object",
                      "properties": {
                        "title": {
                          "type": "string"
                        },
                        "text": {
                          "type": "string"
                        },
                        "confirmText": {
                          "default": "Confirm",
                          "type": "string"
                        },
                        "denyText": {
                          "default": "Cancel",
                          "type": "string"
                        },
                        "tone": {
                          "type": "string",
                          "enum": [
                            "default",
                            "danger"
                          ]
                        }
                      },
                      "required": [
                        "text",
                        "confirmText",
                        "denyText"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "required": [
                    "type",
                    "actionId",
                    "text"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "type",
              "elements"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "link-button"
              },
              "text": {
                "type": "string"
              },
              "url": {
                "type": "string"
              },
              "style": {
                "type": "object",
                "properties": {
                  "tone": {
                    "type": "string",
                    "enum": [
                      "default",
                      "primary",
                      "danger"
                    ]
                  },
                  "disabled": {
                    "type": "boolean"
                  }
                },
                "additionalProperties": false
              }
            },
            "required": [
              "type",
              "text",
              "url"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "field"
              },
              "label": {
                "type": "string"
              },
              "value": {
                "type": "string"
              },
              "short": {
                "type": "boolean"
              }
            },
            "required": [
              "type",
              "label",
              "value"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "context"
              },
              "elements": {
                "minItems": 1,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "text": {
                      "type": "string"
                    },
                    "styles": {
                      "type": "object",
                      "properties": {
                        "bold": {
                          "type": "boolean"
                        },
                        "italic": {
                          "type": "boolean"
                        },
                        "strike": {
                          "type": "boolean"
                        },
                        "code": {
                          "type": "boolean"
                        }
                      },
                      "additionalProperties": false
                    },
                    "mention": {
                      "type": "object",
                      "properties": {
                        "kind": {
                          "type": "string",
                          "enum": [
                            "user",
                            "bot",
                            "channel"
                          ]
                        },
                        "id": {
                          "type": "string"
                        },
                        "label": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "kind",
                        "id"
                      ],
                      "additionalProperties": false
                    }
                  },
                  "required": [
                    "text"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "type",
              "elements"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "attachment"
              },
              "assetId": {
                "type": "string"
              },
              "filename": {
                "type": "string"
              },
              "contentType": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "size": {
                "type": "integer",
                "minimum": 0,
                "maximum": 9007199254740991
              }
            },
            "required": [
              "type",
              "assetId",
              "filename"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "link-card"
              },
              "url": {
                "type": "string"
              },
              "title": {
                "type": "string"
              },
              "description": {
                "type": "string"
              },
              "imageUrl": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "url"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "quote"
              },
              "text": {
                "type": "string"
              },
              "cite": {
                "type": "string"
              },
              "url": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "text"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "status"
              },
              "state": {
                "type": "string",
                "enum": [
                  "info",
                  "success",
                  "warning",
                  "error",
                  "loading"
                ]
              },
              "text": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "state",
              "text"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "code"
              },
              "code": {
                "type": "string"
              },
              "language": {
                "type": "string"
              },
              "filename": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "code"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "task-list"
              },
              "title": {
                "type": "string"
              },
              "tasks": {
                "minItems": 1,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "text": {
                      "type": "string"
                    },
                    "done": {
                      "type": "boolean"
                    }
                  },
                  "required": [
                    "text",
                    "done"
                  ],
                  "additionalProperties": false
                }
              }
            },
            "required": [
              "type",
              "tasks"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "type": {
                "type": "string",
                "const": "callout"
              },
              "tone": {
                "default": "info",
                "type": "string",
                "enum": [
                  "info",
                  "success",
                  "warning",
                  "danger"
                ]
              },
              "title": {
                "type": "string"
              },
              "text": {
                "type": "string"
              }
            },
            "required": [
              "type",
              "tone",
              "text"
            ],
            "additionalProperties": false
          }
        ]
      }
    },
    "replyToId": {
      "type": "string"
    }
  },
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "channelId": {
      "type": "string"
    },
    "authorType": {
      "type": "string",
      "enum": [
        "user",
        "bot"
      ]
    },
    "userId": {
      "type": [
        "string",
        "null"
      ]
    },
    "botId": {
      "type": [
        "string",
        "null"
      ]
    },
    "authorName": {
      "type": "string"
    },
    "authorEmoji": {
      "type": [
        "string",
        "null"
      ]
    },
    "authorAvatarUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "externalId": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "text": {
      "type": "string"
    },
    "blocks": {
      "anyOf": [
        {
          "maxItems": 50,
          "type": "array",
          "items": {
            "oneOf": [
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "markdown"
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "text"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "rich-text"
                  },
                  "elements": {
                    "minItems": 1,
                    "type": "array",
                    "items": {
                      "oneOf": [
                        {
                          "type": "object",
                          "properties": {
                            "type": {
                              "type": "string",
                              "const": "text"
                            },
                            "text": {
                              "type": "string"
                            }
                          },
                          "required": [
                            "type",
                            "text"
                          ],
                          "additionalProperties": false
                        },
                        {
                          "type": "object",
                          "properties": {
                            "type": {
                              "type": "string",
                              "const": "mention"
                            },
                            "kind": {
                              "type": "string",
                              "enum": [
                                "user",
                                "bot"
                              ]
                            },
                            "id": {
                              "type": "string"
                            },
                            "label": {
                              "type": "string"
                            }
                          },
                          "required": [
                            "type",
                            "kind",
                            "id",
                            "label"
                          ],
                          "additionalProperties": false
                        }
                      ]
                    }
                  }
                },
                "required": [
                  "type",
                  "elements"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "divider"
                  }
                },
                "required": [
                  "type"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "image"
                  },
                  "url": {
                    "type": "string"
                  },
                  "alt": {
                    "type": "string"
                  },
                  "title": {
                    "type": "string"
                  },
                  "width": {
                    "type": "integer",
                    "exclusiveMinimum": 0,
                    "maximum": 1200
                  }
                },
                "required": [
                  "type",
                  "url"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "actions"
                  },
                  "elements": {
                    "minItems": 1,
                    "maxItems": 5,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "type": {
                          "type": "string",
                          "const": "button"
                        },
                        "actionId": {
                          "type": "string",
                          "minLength": 1
                        },
                        "text": {
                          "type": "string"
                        },
                        "style": {
                          "type": "object",
                          "properties": {
                            "tone": {
                              "type": "string",
                              "enum": [
                                "default",
                                "primary",
                                "danger"
                              ]
                            },
                            "disabled": {
                              "type": "boolean"
                            }
                          },
                          "additionalProperties": false
                        },
                        "value": {
                          "type": "string"
                        },
                        "confirm": {
                          "type": "object",
                          "properties": {
                            "title": {
                              "type": "string"
                            },
                            "text": {
                              "type": "string"
                            },
                            "confirmText": {
                              "default": "Confirm",
                              "type": "string"
                            },
                            "denyText": {
                              "default": "Cancel",
                              "type": "string"
                            },
                            "tone": {
                              "type": "string",
                              "enum": [
                                "default",
                                "danger"
                              ]
                            }
                          },
                          "required": [
                            "text",
                            "confirmText",
                            "denyText"
                          ],
                          "additionalProperties": false
                        }
                      },
                      "required": [
                        "type",
                        "actionId",
                        "text"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "type",
                  "elements"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "link-button"
                  },
                  "text": {
                    "type": "string"
                  },
                  "url": {
                    "type": "string"
                  },
                  "style": {
                    "type": "object",
                    "properties": {
                      "tone": {
                        "type": "string",
                        "enum": [
                          "default",
                          "primary",
                          "danger"
                        ]
                      },
                      "disabled": {
                        "type": "boolean"
                      }
                    },
                    "additionalProperties": false
                  }
                },
                "required": [
                  "type",
                  "text",
                  "url"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "field"
                  },
                  "label": {
                    "type": "string"
                  },
                  "value": {
                    "type": "string"
                  },
                  "short": {
                    "type": "boolean"
                  }
                },
                "required": [
                  "type",
                  "label",
                  "value"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "context"
                  },
                  "elements": {
                    "minItems": 1,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "text": {
                          "type": "string"
                        },
                        "styles": {
                          "type": "object",
                          "properties": {
                            "bold": {
                              "type": "boolean"
                            },
                            "italic": {
                              "type": "boolean"
                            },
                            "strike": {
                              "type": "boolean"
                            },
                            "code": {
                              "type": "boolean"
                            }
                          },
                          "additionalProperties": false
                        },
                        "mention": {
                          "type": "object",
                          "properties": {
                            "kind": {
                              "type": "string",
                              "enum": [
                                "user",
                                "bot",
                                "channel"
                              ]
                            },
                            "id": {
                              "type": "string"
                            },
                            "label": {
                              "type": "string"
                            }
                          },
                          "required": [
                            "kind",
                            "id"
                          ],
                          "additionalProperties": false
                        }
                      },
                      "required": [
                        "text"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "type",
                  "elements"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "attachment"
                  },
                  "assetId": {
                    "type": "string"
                  },
                  "filename": {
                    "type": "string"
                  },
                  "contentType": {
                    "type": [
                      "string",
                      "null"
                    ]
                  },
                  "size": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9007199254740991
                  }
                },
                "required": [
                  "type",
                  "assetId",
                  "filename"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "link-card"
                  },
                  "url": {
                    "type": "string"
                  },
                  "title": {
                    "type": "string"
                  },
                  "description": {
                    "type": "string"
                  },
                  "imageUrl": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "url"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "quote"
                  },
                  "text": {
                    "type": "string"
                  },
                  "cite": {
                    "type": "string"
                  },
                  "url": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "text"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "status"
                  },
                  "state": {
                    "type": "string",
                    "enum": [
                      "info",
                      "success",
                      "warning",
                      "error",
                      "loading"
                    ]
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "state",
                  "text"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "code"
                  },
                  "code": {
                    "type": "string"
                  },
                  "language": {
                    "type": "string"
                  },
                  "filename": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "code"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "task-list"
                  },
                  "title": {
                    "type": "string"
                  },
                  "tasks": {
                    "minItems": 1,
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "text": {
                          "type": "string"
                        },
                        "done": {
                          "type": "boolean"
                        }
                      },
                      "required": [
                        "text",
                        "done"
                      ],
                      "additionalProperties": false
                    }
                  }
                },
                "required": [
                  "type",
                  "tasks"
                ],
                "additionalProperties": false
              },
              {
                "type": "object",
                "properties": {
                  "type": {
                    "type": "string",
                    "const": "callout"
                  },
                  "tone": {
                    "default": "info",
                    "type": "string",
                    "enum": [
                      "info",
                      "success",
                      "warning",
                      "danger"
                    ]
                  },
                  "title": {
                    "type": "string"
                  },
                  "text": {
                    "type": "string"
                  }
                },
                "required": [
                  "type",
                  "tone",
                  "text"
                ],
                "additionalProperties": false
              }
            ]
          }
        },
        {
          "type": "null"
        }
      ]
    },
    "replyToId": {
      "type": [
        "string",
        "null"
      ]
    },
    "replyTo": {
      "anyOf": [
        {
          "type": "object",
          "properties": {
            "id": {
              "type": "string"
            },
            "authorName": {
              "type": "string"
            },
            "snippet": {
              "type": "string"
            }
          },
          "required": [
            "id",
            "authorName",
            "snippet"
          ],
          "additionalProperties": false
        },
        {
          "type": "null"
        }
      ]
    },
    "editedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "deletedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "reactions": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "emoji": {
            "type": "string"
          },
          "count": {
            "type": "number"
          },
          "mine": {
            "type": "boolean"
          }
        },
        "required": [
          "emoji",
          "count",
          "mine"
        ],
        "additionalProperties": false
      }
    },
    "pinned": {
      "type": "boolean"
    },
    "saved": {
      "type": "boolean"
    }
  },
  "required": [
    "id",
    "channelId",
    "authorType",
    "userId",
    "botId",
    "authorName",
    "authorEmoji",
    "authorAvatarUrl",
    "externalId",
    "sourceUrl",
    "text",
    "blocks",
    "replyToId",
    "replyTo",
    "editedAt",
    "deletedAt",
    "createdAt",
    "reactions",
    "pinned",
    "saved"
  ],
  "additionalProperties": false
}
```

### `GET /bots/actions` — listBotActions

Durable inbox of interactive message button clicks addressed to the calling bot. Unacknowledged only by default.

- **Auth**: `apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "includeAcknowledged": {
      "type": "boolean"
    }
  },
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "actions": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "messageId": {
            "type": "string"
          },
          "channelId": {
            "type": "string"
          },
          "botId": {
            "type": "string"
          },
          "actionId": {
            "type": "string"
          },
          "value": {
            "type": [
              "string",
              "null"
            ]
          },
          "userId": {
            "type": "string"
          },
          "acknowledgedAt": {
            "type": [
              "string",
              "null"
            ]
          },
          "createdAt": {
            "type": "string"
          }
        },
        "required": [
          "id",
          "messageId",
          "channelId",
          "botId",
          "actionId",
          "value",
          "userId",
          "acknowledgedAt",
          "createdAt"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "actions"
  ],
  "additionalProperties": false
}
```

### `POST /bots/actions/:id/ack` — acknowledgeBotAction

Marks one interactive-message action processed by the calling bot.

- **Auth**: `apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `GET /lists` — listConversationLists

Lists the dynamic top-level conversation lists visible to the caller. Lists may be workspace-wide or scoped to one accessible space. Messages is created automatically as the default list.

- **Auth**: `session`

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "spaceId": {
        "type": [
          "string",
          "null"
        ]
      },
      "name": {
        "type": "string"
      },
      "position": {
        "type": "number"
      },
      "isDefault": {
        "type": "boolean"
      },
      "conversationCount": {
        "type": "number"
      },
      "unreadCount": {
        "type": "number"
      },
      "createdAt": {
        "type": "string"
      },
      "updatedAt": {
        "type": "string"
      }
    },
    "required": [
      "id",
      "spaceId",
      "name",
      "position",
      "isDefault",
      "conversationCount",
      "unreadCount",
      "createdAt",
      "updatedAt"
    ],
    "additionalProperties": false
  }
}
```

### `POST /lists` — createConversationList

Creates an isolated conversation list/tab, optionally scoped to a space.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1
    },
    "spaceId": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "name"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "spaceId": {
      "type": [
        "string",
        "null"
      ]
    },
    "name": {
      "type": "string"
    },
    "position": {
      "type": "number"
    },
    "isDefault": {
      "type": "boolean"
    },
    "conversationCount": {
      "type": "number"
    },
    "unreadCount": {
      "type": "number"
    },
    "createdAt": {
      "type": "string"
    },
    "updatedAt": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "spaceId",
    "name",
    "position",
    "isDefault",
    "conversationCount",
    "unreadCount",
    "createdAt",
    "updatedAt"
  ],
  "additionalProperties": false
}
```

### `PATCH /lists/:id` — updateConversationList

Renames, reorders, or changes the space scope of a conversation list.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "spaceId": {
      "type": [
        "string",
        "null"
      ]
    },
    "position": {
      "type": "number"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `DELETE /lists/:id` — deleteConversationList

Deletes a non-default empty list. Move or delete its conversations first.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "ok": {
      "type": "boolean"
    }
  },
  "required": [
    "ok"
  ],
  "additionalProperties": false
}
```

### `GET /lists/:id/conversations` — listListConversations

Lists only the conversations isolated inside one visible list.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "listId": {
        "type": [
          "string",
          "null"
        ]
      },
      "kind": {
        "type": "string",
        "enum": [
          "channel",
          "dm"
        ]
      },
      "name": {
        "type": "string"
      },
      "topic": {
        "type": [
          "string",
          "null"
        ]
      },
      "isReadOnly": {
        "type": "boolean"
      },
      "sourceProvider": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourceExternalId": {
        "type": [
          "string",
          "null"
        ]
      },
      "sourceUrl": {
        "type": [
          "string",
          "null"
        ]
      },
      "avatarUrl": {
        "type": [
          "string",
          "null"
        ]
      },
      "dmKey": {
        "type": [
          "string",
          "null"
        ]
      },
      "position": {
        "type": "number"
      },
      "createdBy": {
        "type": [
          "string",
          "null"
        ]
      },
      "createdByType": {
        "type": "string",
        "enum": [
          "user",
          "bot"
        ]
      },
      "lastMessageAt": {
        "type": [
          "string",
          "null"
        ]
      },
      "archivedAt": {
        "type": [
          "string",
          "null"
        ]
      },
      "createdAt": {
        "type": "string"
      },
      "updatedAt": {
        "type": "string"
      },
      "unreadCount": {
        "type": "number"
      },
      "memberCount": {
        "type": "number"
      },
      "members": {
        "type": "array",
        "items": {
          "type": "object",
          "properties": {
            "id": {
              "type": "string"
            },
            "type": {
              "type": "string",
              "enum": [
                "user",
                "bot"
              ]
            },
            "userId": {
              "type": [
                "string",
                "null"
              ]
            },
            "botId": {
              "type": [
                "string",
                "null"
              ]
            },
            "name": {
              "type": "string"
            },
            "avatarEmoji": {
              "type": [
                "string",
                "null"
              ]
            },
            "role": {
              "type": "string",
              "enum": [
                "member",
                "admin"
              ]
            }
          },
          "required": [
            "id",
            "type",
            "userId",
            "botId",
            "name",
            "avatarEmoji",
            "role"
          ],
          "additionalProperties": false
        }
      }
    },
    "required": [
      "id",
      "listId",
      "kind",
      "name",
      "topic",
      "isReadOnly",
      "sourceProvider",
      "sourceExternalId",
      "sourceUrl",
      "avatarUrl",
      "dmKey",
      "position",
      "createdBy",
      "createdByType",
      "lastMessageAt",
      "archivedAt",
      "createdAt",
      "updatedAt",
      "unreadCount",
      "memberCount",
      "members"
    ],
    "additionalProperties": false
  }
}
```

### `POST /lists/:id/conversations` — createListConversation

Creates a conversation in a list. Each conversation independently chooses isReadOnly; optional source metadata supports local copies from Slack, Teams, WhatsApp, or any external system.

- **Auth**: `session`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "kind": {
      "type": "string",
      "enum": [
        "channel",
        "dm"
      ]
    },
    "topic": {
      "type": "string"
    },
    "isReadOnly": {
      "type": "boolean"
    },
    "sourceProvider": {
      "type": "string"
    },
    "sourceExternalId": {
      "type": "string"
    },
    "sourceUrl": {
      "type": "string"
    },
    "avatarUrl": {
      "type": "string"
    }
  },
  "required": [
    "id",
    "name"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "listId": {
      "type": [
        "string",
        "null"
      ]
    },
    "kind": {
      "type": "string",
      "enum": [
        "channel",
        "dm"
      ]
    },
    "name": {
      "type": "string"
    },
    "topic": {
      "type": [
        "string",
        "null"
      ]
    },
    "isReadOnly": {
      "type": "boolean"
    },
    "sourceProvider": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceExternalId": {
      "type": [
        "string",
        "null"
      ]
    },
    "sourceUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "avatarUrl": {
      "type": [
        "string",
        "null"
      ]
    },
    "dmKey": {
      "type": [
        "string",
        "null"
      ]
    },
    "position": {
      "type": "number"
    },
    "createdBy": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdByType": {
      "type": "string",
      "enum": [
        "user",
        "bot"
      ]
    },
    "lastMessageAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "archivedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "updatedAt": {
      "type": "string"
    },
    "unreadCount": {
      "type": "number"
    },
    "memberCount": {
      "type": "number"
    },
    "members": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "type": {
            "type": "string",
            "enum": [
              "user",
              "bot"
            ]
          },
          "userId": {
            "type": [
              "string",
              "null"
            ]
          },
          "botId": {
            "type": [
              "string",
              "null"
            ]
          },
          "name": {
            "type": "string"
          },
          "avatarEmoji": {
            "type": [
              "string",
              "null"
            ]
          },
          "role": {
            "type": "string",
            "enum": [
              "member",
              "admin"
            ]
          }
        },
        "required": [
          "id",
          "type",
          "userId",
          "botId",
          "name",
          "avatarEmoji",
          "role"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "id",
    "listId",
    "kind",
    "name",
    "topic",
    "isReadOnly",
    "sourceProvider",
    "sourceExternalId",
    "sourceUrl",
    "avatarUrl",
    "dmKey",
    "position",
    "createdBy",
    "createdByType",
    "lastMessageAt",
    "archivedAt",
    "createdAt",
    "updatedAt",
    "unreadCount",
    "memberCount",
    "members"
  ],
  "additionalProperties": false
}
```

### `POST /conversations/:id/import` — importConversationMessages

Idempotently stores immutable local message copies in a read-only conversation. Source-specific collectors normalize into this provider-neutral envelope.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    },
    "messages": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "externalId": {
            "type": "string"
          },
          "senderName": {
            "type": "string"
          },
          "senderAvatarUrl": {
            "type": "string"
          },
          "text": {
            "type": "string"
          },
          "sourceUrl": {
            "type": "string"
          },
          "sentAt": {
            "type": "string"
          }
        },
        "required": [
          "externalId",
          "senderName",
          "text",
          "sentAt"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "id",
    "messages"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "inserted": {
      "type": "number"
    },
    "duplicate": {
      "type": "number"
    }
  },
  "required": [
    "inserted",
    "duplicate"
  ],
  "additionalProperties": false
}
```

### `GET /search` — search

Full-text-ish message search (ILIKE over the text projection) feeding the Gateway's federated search fan-out.

- **Auth**: `session-or-apiKey`
- **Capability**: `search`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "q": {
      "type": "string"
    }
  },
  "required": [
    "q"
  ],
  "additionalProperties": false
}
```

**Response**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "results": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "title": {
            "type": "string"
          },
          "snippet": {
            "type": "string"
          },
          "url": {
            "type": "string"
          },
          "channelId": {
            "type": "string"
          },
          "createdAt": {
            "type": "string"
          }
        },
        "required": [
          "id",
          "title",
          "snippet",
          "url",
          "channelId",
          "createdAt"
        ],
        "additionalProperties": false
      }
    }
  },
  "required": [
    "results"
  ],
  "additionalProperties": false
}
```
