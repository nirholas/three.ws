// Usage events per UTC day, person and event kind.
// Name this query UsageDaily. It reads the FeedUrl parameter.
let
    Source = OData.Feed(FeedUrl, null, [Implementation = "2.0"]),
    Rows = Source{[Name = "UsageDaily", Signature = "table"]}[Data],
    Columns = Table.SelectColumns(Rows, {"Id", "Date", "TeamId", "TeamName", "UserId", "UserName", "UserEmail", "Metric", "Quantity", "Bytes", "ErrorCount"}),
    Typed = Table.TransformColumnTypes(Columns, {
        {"Id", type text},
        {"Date", type date},
        {"TeamId", type text},
        {"TeamName", type text},
        {"UserId", type text},
        {"UserName", type text},
        {"UserEmail", type text},
        {"Metric", type text},
        {"Quantity", Int64.Type},
        {"Bytes", Int64.Type},
        {"ErrorCount", Int64.Type}
    })
in
    Typed
