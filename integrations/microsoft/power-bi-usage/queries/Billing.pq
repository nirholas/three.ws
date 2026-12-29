// Metered quantities as reported to the billing source.
// Name this query Billing. It reads the FeedUrl parameter.
let
    Source = OData.Feed(FeedUrl, null, [Implementation = "2.0"]),
    Rows = Source{[Name = "Billing", Signature = "table"]}[Data],
    Columns = Table.SelectColumns(Rows, {"Id", "PeriodStart", "Granularity", "TeamId", "TeamName", "UserId", "UserName", "UserEmail", "Source", "SubscriptionId", "Plan", "Dimension", "Quantity", "AmountUsd", "Status"}),
    Typed = Table.TransformColumnTypes(Columns, {
        {"Id", type text},
        {"PeriodStart", type datetimezone},
        {"Granularity", type text},
        {"TeamId", type text},
        {"TeamName", type text},
        {"UserId", type text},
        {"UserName", type text},
        {"UserEmail", type text},
        {"Source", type text},
        {"SubscriptionId", type text},
        {"Plan", type text},
        {"Dimension", type text},
        {"Quantity", type number},
        {"AmountUsd", type number},
        {"Status", type text}
    })
in
    Typed
