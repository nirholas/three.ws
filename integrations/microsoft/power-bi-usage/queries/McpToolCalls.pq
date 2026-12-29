// One row per MCP tool call.
// Name this query McpToolCalls. It reads the FeedUrl parameter.
let
    Source = OData.Feed(FeedUrl, null, [Implementation = "2.0"]),
    Rows = Source{[Name = "McpToolCalls", Signature = "table"]}[Data],
    Columns = Table.SelectColumns(Rows, {"Id", "Timestamp", "TeamId", "TeamName", "UserId", "UserName", "UserEmail", "Tool", "Status", "DurationMs", "ClientId", "AgentId"}),
    Typed = Table.TransformColumnTypes(Columns, {
        {"Id", type text},
        {"Timestamp", type datetimezone},
        {"TeamId", type text},
        {"TeamName", type text},
        {"UserId", type text},
        {"UserName", type text},
        {"UserEmail", type text},
        {"Tool", type text},
        {"Status", type text},
        {"DurationMs", Int64.Type},
        {"ClientId", type text},
        {"AgentId", type text}
    })
in
    Typed
