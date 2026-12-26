' Asks the hub for the TV feed once a minute. It only ever reads.
sub init()
    m.top.functionName = "pollFeed"
end sub

sub pollFeed()
    port = CreateObject("roMessagePort")
    m.top.observeField("refresh", port)
    while true
        m.top.result = fetchFeed()
        wait(60000, port) ' a refresh request ends the wait early
    end while
end sub

function fetchFeed() as object
    port = CreateObject("roMessagePort")
    request = CreateObject("roUrlTransfer")
    request.SetMessagePort(port)
    request.SetCertificatesFile("common:/certs/ca-bundle.crt")
    request.InitClientCertificates()
    request.SetUrl(m.top.url)
    request.AddHeader("apikey", m.top.apiKey)
    request.AddHeader("Content-Type", "application/json")
    request.RetainBodyOnError(true)
    if not request.AsyncPostFromString(FormatJson({ device_key: m.top.deviceKey })) then return { code: 0 }

    event = wait(20000, port)
    if type(event) <> "roUrlEvent"
        request.AsyncCancel()
        return { code: 0 }
    end if
    code = event.GetResponseCode()
    if code <> 200 then return { code: code }
    feed = ParseJson(event.GetString())
    if type(feed) <> "roAssociativeArray" or type(feed.projects) <> "roArray" then return { code: 0 }
    return { code: 200, feed: feed }
end function
