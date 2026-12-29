// LLM calls and tokens per UTC day, person, provider and model.
// Name this query LlmUsage. It reads the FeedUrl parameter.
let
    Source = OData.Feed(FeedUrl, null, [Implementation = "2.0"]),
    Rows = Source{[Name = "LlmUsage", Signature = "table"]}[Data],
    Columns = Table.SelectColumns(Rows, {"Id", "Date", "TeamId", "TeamName", "UserId", "UserName", "UserEmail", "Provider", "Model", "Calls", "InputTokens", "OutputTokens", "CostUsd"}),
    Typed = Table.TransformColumnTypes(Columns, {
        {"Id", type text},
        {"Date", type date},
        {"TeamId", type text},
        {"TeamName", type text},
        {"UserId", type text},
        {"UserName", type text},
        {"UserEmail", type text},
        {"Provider", type text},
        {"Model", type text},
        {"Calls", Int64.Type},
        {"InputTokens", Int64.Type},
        {"OutputTokens", Int64.Type},
        {"CostUsd", type number}
    })
in
    Typed
