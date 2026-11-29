# ENDPOINTS.md — TwoLoop

> **Generated file — do not hand-edit.** Source of truth is `src/manifest.ts` (Zod schemas). Regenerate with `pnpm gen:docs`.

Visual workflow automation with durable executions, scripts, agents, connectors, triggers and subworkflows.

- **Shape**: backend+webapp
- **Base path (via Gateway)**: `/apps/twoloop/api`
- **Capabilities**: none
- **Core deps**: core-data, core-platform, core-async

_Generated: 2026-11-29T10:31:32.402Z_

## Endpoints

### `GET /workflows` — listWorkflows

List workflows in the current workspace.

- **Auth**: `session-or-apiKey`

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
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "spaceId": {
        "type": "string"
      },
      "name": {
        "type": "string"
      },
      "description": {
        "type": [
          "string",
          "null"
        ]
      },
      "enabled": {
        "type": "boolean"
      },
      "draftVersion": {
        "type": "number"
      },
      "publishedVersion": {
        "type": [
          "number",
          "null"
        ]
      },
      "definition": {
        "type": "object",
        "properties": {
          "version": {
            "type": "number"
          },
          "nodes": {
            "type": "array",
            "items": {
              "type": "object",
              "propertyNames": {
                "type": "string"
              },
              "additionalProperties": {}
            }
          },
          "edges": {
            "type": "array",
            "items": {
              "type": "object",
              "propertyNames": {
                "type": "string"
              },
              "additionalProperties": {}
            }
          },
          "viewport": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {
              "type": "number"
            }
          }
        },
        "required": [
          "nodes",
          "edges"
        ],
        "additionalProperties": false
      },
      "inputSchema": {},
      "outputSchema": {},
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
      "description",
      "enabled",
      "draftVersion",
      "publishedVersion",
      "definition",
      "inputSchema",
      "outputSchema",
      "createdAt",
      "updatedAt"
    ],
    "additionalProperties": false
  }
}
```

### `POST /workflows` — createWorkflow

Create a workflow draft.

- **Auth**: `session-or-apiKey`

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
    "description": {
      "type": "string"
    },
    "spaceId": {
      "type": "string",
      "minLength": 1
    },
    "enabled": {
      "type": "boolean"
    },
    "definition": {
      "type": "object",
      "properties": {
        "version": {
          "type": "number"
        },
        "nodes": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "edges": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "viewport": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "number"
          }
        }
      },
      "required": [
        "nodes",
        "edges"
      ],
      "additionalProperties": false
    },
    "inputSchema": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    },
    "outputSchema": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    }
  },
  "required": [
    "name",
    "spaceId",
    "definition"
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
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "description": {
      "type": [
        "string",
        "null"
      ]
    },
    "enabled": {
      "type": "boolean"
    },
    "draftVersion": {
      "type": "number"
    },
    "publishedVersion": {
      "type": [
        "number",
        "null"
      ]
    },
    "definition": {
      "type": "object",
      "properties": {
        "version": {
          "type": "number"
        },
        "nodes": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "edges": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "viewport": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "number"
          }
        }
      },
      "required": [
        "nodes",
        "edges"
      ],
      "additionalProperties": false
    },
    "inputSchema": {},
    "outputSchema": {},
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
    "description",
    "enabled",
    "draftVersion",
    "publishedVersion",
    "definition",
    "inputSchema",
    "outputSchema",
    "createdAt",
    "updatedAt"
  ],
  "additionalProperties": false
}
```

### `GET /workflows/:id` — getWorkflow

Get a workflow and its current draft.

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
    "spaceId": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "description": {
      "type": [
        "string",
        "null"
      ]
    },
    "enabled": {
      "type": "boolean"
    },
    "draftVersion": {
      "type": "number"
    },
    "publishedVersion": {
      "type": [
        "number",
        "null"
      ]
    },
    "definition": {
      "type": "object",
      "properties": {
        "version": {
          "type": "number"
        },
        "nodes": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "edges": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "viewport": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "number"
          }
        }
      },
      "required": [
        "nodes",
        "edges"
      ],
      "additionalProperties": false
    },
    "inputSchema": {},
    "outputSchema": {},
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
    "description",
    "enabled",
    "draftVersion",
    "publishedVersion",
    "definition",
    "inputSchema",
    "outputSchema",
    "createdAt",
    "updatedAt"
  ],
  "additionalProperties": false
}
```

### `PATCH /workflows/:id` — updateWorkflow

Update a workflow draft.

- **Auth**: `session-or-apiKey`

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
    "description": {
      "type": "string"
    },
    "spaceId": {
      "type": "string",
      "minLength": 1
    },
    "enabled": {
      "type": "boolean"
    },
    "definition": {
      "type": "object",
      "properties": {
        "version": {
          "type": "number"
        },
        "nodes": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "edges": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "viewport": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "number"
          }
        }
      },
      "required": [
        "nodes",
        "edges"
      ],
      "additionalProperties": false
    },
    "inputSchema": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    },
    "outputSchema": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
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
    "spaceId": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "description": {
      "type": [
        "string",
        "null"
      ]
    },
    "enabled": {
      "type": "boolean"
    },
    "draftVersion": {
      "type": "number"
    },
    "publishedVersion": {
      "type": [
        "number",
        "null"
      ]
    },
    "definition": {
      "type": "object",
      "properties": {
        "version": {
          "type": "number"
        },
        "nodes": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "edges": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "viewport": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "number"
          }
        }
      },
      "required": [
        "nodes",
        "edges"
      ],
      "additionalProperties": false
    },
    "inputSchema": {},
    "outputSchema": {},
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
    "description",
    "enabled",
    "draftVersion",
    "publishedVersion",
    "definition",
    "inputSchema",
    "outputSchema",
    "createdAt",
    "updatedAt"
  ],
  "additionalProperties": false
}
```

### `DELETE /workflows/:id` — deleteWorkflow

Delete a workflow and its execution history.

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

### `POST /workflows/:id/validate` — validateWorkflow

Validate graph, mappings and subworkflow recursion.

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
    "valid": {
      "type": "boolean"
    },
    "errors": {
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  },
  "required": [
    "valid",
    "errors"
  ],
  "additionalProperties": false
}
```

### `POST /workflows/:id/publish` — publishWorkflow

Publish an immutable workflow version and activate triggers.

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
    "spaceId": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "description": {
      "type": [
        "string",
        "null"
      ]
    },
    "enabled": {
      "type": "boolean"
    },
    "draftVersion": {
      "type": "number"
    },
    "publishedVersion": {
      "type": [
        "number",
        "null"
      ]
    },
    "definition": {
      "type": "object",
      "properties": {
        "version": {
          "type": "number"
        },
        "nodes": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "edges": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "viewport": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "number"
          }
        }
      },
      "required": [
        "nodes",
        "edges"
      ],
      "additionalProperties": false
    },
    "inputSchema": {},
    "outputSchema": {},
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
    "description",
    "enabled",
    "draftVersion",
    "publishedVersion",
    "definition",
    "inputSchema",
    "outputSchema",
    "createdAt",
    "updatedAt"
  ],
  "additionalProperties": false
}
```

### `POST /workflows/:id/run` — runWorkflow

Run a draft or published workflow manually.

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
    "input": {},
    "version": {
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
    "id": {
      "type": "string"
    },
    "workflowId": {
      "type": "string"
    },
    "workflowName": {
      "type": "string"
    },
    "version": {
      "type": "number"
    },
    "status": {
      "type": "string"
    },
    "trigger": {},
    "input": {},
    "output": {},
    "error": {},
    "parentExecutionId": {
      "type": [
        "string",
        "null"
      ]
    },
    "parentNodeExecutionId": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "startedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "finishedAt": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "id",
    "workflowId",
    "version",
    "status",
    "trigger",
    "input",
    "output",
    "error",
    "parentExecutionId",
    "parentNodeExecutionId",
    "createdAt",
    "startedAt",
    "finishedAt"
  ],
  "additionalProperties": false
}
```

### `GET /executions` — listExecutions

List executions, optionally filtered by workflow/status.

- **Auth**: `session-or-apiKey`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "workflowId": {
      "type": "string"
    },
    "status": {
      "type": "string"
    },
    "limit": {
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
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "workflowId": {
        "type": "string"
      },
      "workflowName": {
        "type": "string"
      },
      "version": {
        "type": "number"
      },
      "status": {
        "type": "string"
      },
      "trigger": {},
      "input": {},
      "output": {},
      "error": {},
      "parentExecutionId": {
        "type": [
          "string",
          "null"
        ]
      },
      "parentNodeExecutionId": {
        "type": [
          "string",
          "null"
        ]
      },
      "createdAt": {
        "type": "string"
      },
      "startedAt": {
        "type": [
          "string",
          "null"
        ]
      },
      "finishedAt": {
        "type": [
          "string",
          "null"
        ]
      }
    },
    "required": [
      "id",
      "workflowId",
      "version",
      "status",
      "trigger",
      "input",
      "output",
      "error",
      "parentExecutionId",
      "parentNodeExecutionId",
      "createdAt",
      "startedAt",
      "finishedAt"
    ],
    "additionalProperties": false
  }
}
```

### `GET /executions/:id` — getExecution

Get execution and all node inputs, outputs, errors and attempts.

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
    "workflowId": {
      "type": "string"
    },
    "workflowName": {
      "type": "string"
    },
    "version": {
      "type": "number"
    },
    "status": {
      "type": "string"
    },
    "trigger": {},
    "input": {},
    "output": {},
    "error": {},
    "parentExecutionId": {
      "type": [
        "string",
        "null"
      ]
    },
    "parentNodeExecutionId": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "startedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "finishedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "nodes": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "executionId": {
            "type": "string"
          },
          "nodeId": {
            "type": "string"
          },
          "nodeKey": {
            "type": "string"
          },
          "name": {
            "type": "string"
          },
          "type": {
            "type": "string"
          },
          "status": {
            "type": "string"
          },
          "input": {},
          "output": {},
          "error": {},
          "logs": {},
          "external": {},
          "attempts": {
            "type": "number"
          },
          "createdAt": {
            "type": "string"
          },
          "startedAt": {
            "type": [
              "string",
              "null"
            ]
          },
          "finishedAt": {
            "type": [
              "string",
              "null"
            ]
          }
        },
        "required": [
          "id",
          "executionId",
          "nodeId",
          "nodeKey",
          "name",
          "type",
          "status",
          "input",
          "output",
          "error",
          "logs",
          "external",
          "attempts",
          "createdAt",
          "startedAt",
          "finishedAt"
        ],
        "additionalProperties": false
      }
    },
    "definition": {
      "type": "object",
      "properties": {
        "version": {
          "type": "number"
        },
        "nodes": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "edges": {
          "type": "array",
          "items": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "viewport": {
          "type": "object",
          "propertyNames": {
            "type": "string"
          },
          "additionalProperties": {
            "type": "number"
          }
        }
      },
      "required": [
        "nodes",
        "edges"
      ],
      "additionalProperties": false
    }
  },
  "required": [
    "id",
    "workflowId",
    "version",
    "status",
    "trigger",
    "input",
    "output",
    "error",
    "parentExecutionId",
    "parentNodeExecutionId",
    "createdAt",
    "startedAt",
    "finishedAt",
    "nodes",
    "definition"
  ],
  "additionalProperties": false
}
```

### `POST /executions/:id/cancel` — cancelExecution

Cancel pending work and active external runs.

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

### `POST /executions/:id/retry` — retryExecution

Create a new execution from the same immutable definition.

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
    "workflowId": {
      "type": "string"
    },
    "workflowName": {
      "type": "string"
    },
    "version": {
      "type": "number"
    },
    "status": {
      "type": "string"
    },
    "trigger": {},
    "input": {},
    "output": {},
    "error": {},
    "parentExecutionId": {
      "type": [
        "string",
        "null"
      ]
    },
    "parentNodeExecutionId": {
      "type": [
        "string",
        "null"
      ]
    },
    "createdAt": {
      "type": "string"
    },
    "startedAt": {
      "type": [
        "string",
        "null"
      ]
    },
    "finishedAt": {
      "type": [
        "string",
        "null"
      ]
    }
  },
  "required": [
    "id",
    "workflowId",
    "version",
    "status",
    "trigger",
    "input",
    "output",
    "error",
    "parentExecutionId",
    "parentNodeExecutionId",
    "createdAt",
    "startedAt",
    "finishedAt"
  ],
  "additionalProperties": false
}
```

### `GET /executions/:id/events` — executionEvents

SSE stream of execution changes.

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

### `POST /public/hooks/:publicId` — webhookTrigger

Trigger a published workflow from a webhook.

- **Auth**: `public`

**Request**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "publicId": {
      "type": "string"
    }
  },
  "required": [
    "publicId"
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
    "executionId": {
      "type": "string"
    }
  },
  "required": [
    "executionId"
  ],
  "additionalProperties": false
}
```

### `GET /editor-metadata` — editorMetadata

List available Toolkit instances/tools and Artisan agents.

- **Auth**: `session-or-apiKey`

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
    "instances": {},
    "agents": {}
  },
  "required": [
    "instances",
    "agents"
  ],
  "additionalProperties": false
}
```
