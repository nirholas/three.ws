// Forge 3D generation jobs started while signed in.
// Name this query Generations. It reads the FeedUrl parameter.
let
    Source = OData.Feed(FeedUrl, null, [Implementation = "2.0"]),
    Rows = Source{[Name = "Generations", Signature = "table"]}[Data],
    Columns = Table.SelectColumns(Rows, {"Id", "CreatedAt", "CompletedAt", "TeamId", "TeamName", "UserId", "UserName", "UserEmail", "Tier", "Path", "Backend", "Status", "Outcome", "DurationSeconds", "SizeBytes"}),
    Typed = Table.TransformColumnTypes(Columns, {
        {"Id", type text},
        {"CreatedAt", type datetimezone},
        {"CompletedAt", type datetimezone},
        {"TeamId", type text},
        {"TeamName", type text},
        {"UserId", type text},
        {"UserName", type text},
        {"UserEmail", type text},
        {"Tier", type text},
        {"Path", type text},
        {"Backend", type text},
        {"Status", type text},
        {"Outcome", type text},
        {"DurationSeconds", type number},
        {"SizeBytes", Int64.Type}
    })
in
    Typed
