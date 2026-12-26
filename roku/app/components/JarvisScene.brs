' Jarvis on the TV, in the hub's Hologram look.
' Gold = needs you, cyan = an AI is working on it, coral = stuck, dim = quiet.
sub init()
    m.color = { ice: "0xD9F6FFFF", bright: "0xF2FCFFFF", mist: "0x84B3C6FF", cyan: "0x58CFF2FF", gold: "0xFFC24BFF", coral: "0xFF7466FF", quiet: "0x2B6F8EFF" }
    m.center = 320
    m.feed = invalid
    m.updatedAt = invalid
    m.problem = ""
    m.minuteShown = -1
    m.busy = false

    m.stage = m.top.findNode("stage")
    m.hello = styled("hello", 300, 50, m.color.bright)
    m.clock = styled("clock", 300, 66, m.color.bright)
    m.date = styled("date", 500, 32, m.color.mist)
    m.count = styled("count", 500, 112, m.color.bright)
    m.countText = styled("countText", 500, 32, m.color.gold)
    m.say = styled("say", 300, 42, m.color.ice)
    m.status = styled("status", 500, 30, m.color.mist)
    m.slices = m.top.findNode("slices")
    m.panels = m.top.findNode("panels")
    m.lab = m.top.findNode("lab")
    m.top.findNode("awake").disableScreenSaver = true

    m.art = ParseJson(ReadAsciiFile("pkg:/images/art.json"))
    buildMinutes()
    buildBall()

    m.tick = m.top.findNode("tick")
    m.tick.observeField("fire", "onTick")
    m.tick.control = "start"

    m.config = ParseJson(ReadAsciiFile("pkg:/data/config.json"))
    if m.config.mode = "live"
        m.problem = "Connecting to your hub"
        m.task = CreateObject("roSGNode", "FeedTask")
        m.task.url = m.config.url
        m.task.apiKey = m.config.apiKey
        m.task.deviceKey = m.config.deviceKey
        m.task.observeField("result", "onResult")
        m.task.control = "RUN"
    else
        m.feed = ParseJson(ReadAsciiFile("pkg:/data/sample.json"))
    end if
    onTick()
    m.top.findNode("open").control = "start"
    m.top.setFocus(true)
end sub

' ---------- text and picture helpers ----------
function font(weight as integer, size as integer) as object
    node = CreateObject("roSGNode", "Font")
    node.uri = "pkg:/fonts/saira-" + weight.ToStr() + ".ttf"
    node.size = size
    return node
end function

function styled(id as string, weight as integer, size as integer, color as string) as object
    label = m.top.findNode(id)
    label.font = font(weight, size)
    label.color = color
    return label
end function

function addText(parent as object, text as string, x as integer, y as integer, width as integer, weight as integer, size as integer, color as string, align = "left" as string) as object
    label = parent.createChild("Label")
    label.font = font(weight, size)
    label.color = color
    label.width = width
    label.height = Int(size * 1.4)
    label.vertAlign = "center"
    label.horizAlign = align
    label.ellipsisText = "…"
    label.text = text
    label.translation = [x, y]
    return label
end function

sub addArt(parent as object, name as string, color as string)
    bounds = m.art[name]
    picture = parent.createChild("Poster")
    picture.uri = "pkg:/images/ring/" + name + ".png"
    picture.width = bounds[2]
    picture.height = bounds[3]
    picture.translation = [bounds[0], bounds[1]]
    picture.blendColor = color
end sub

sub clear(group as object)
    group.removeChildrenIndex(group.getChildCount(), 0)
end sub

' ---------- the ball of light ----------
' Every frame is loaded up front and shown in turn, so nothing loads while it moves.
sub buildBall()
    ball = m.top.findNode("ball")
    m.frames = []
    for i = 0 to 19
        m.frames.push(ballFrame(ball, "weave-" + i.ToStr()))
    end for
    for i = 0 to 39
        m.frames.push(ballFrame(ball, "ball-" + i.ToStr()))
    end for
    m.frameShown = 0
    m.frameTimer = m.top.findNode("frame")
    m.frameTimer.observeField("fire", "onFrame")
    m.frameTimer.control = "start"
end sub

function ballFrame(ball as object, name as string) as object
    picture = ball.createChild("Poster")
    picture.loadSync = true
    picture.width = 380
    picture.height = 380
    picture.uri = "pkg:/images/" + name + ".png"
    picture.visible = false
    return picture
end function

sub onFrame()
    before = m.frameShown
    m.frameShown = before + 1
    if m.frameShown = 60 then m.frameShown = 20 ' the first 20 only weave it in
    m.frames[m.frameShown].visible = true
    m.frames[before].visible = false
end sub

' ---------- the clock ----------
sub buildMinutes()
    group = m.top.findNode("minutes")
    for i = 0 to 59
        addArt(group, "minute-" + i.ToStr(), m.color.quiet)
    end for
    m.minutes = group
end sub

sub onTick()
    moment = localNow()
    minute = moment.GetMinutes()
    if minute = m.minuteShown then return
    m.minuteShown = minute
    m.clock.text = clockText(moment)
    m.hello.text = greeting(moment.GetHours()) + ", Zara"
    m.date.text = moment.GetWeekday() + ", " + monthShort(moment.GetMonth()) + " " + moment.GetDayOfMonth().ToStr()
    for i = 0 to 59
        color = m.color.quiet
        if i <= minute then color = m.color.ice
        m.minutes.getChild(i).blendColor = color
    end for
    ' Move everything a few pixels now and then so nothing sits still on the panel for hours.
    spots = [[0, 0], [5, 3], [-4, 5], [-6, -3], [4, -5]]
    m.stage.translation = spots[Int(minute / 3) mod 5]
    draw() ' dates and "is this old?" checks depend on the time
end sub

' ---------- the feed ----------
sub onResult()
    result = m.task.result
    if result.code = 200
        m.feed = result.feed
        m.updatedAt = localNow()
        m.problem = ""
    else if result.code = 400 or result.code = 401 or result.code = 403
        ' The hub no longer accepts this TV, so stop showing its last answer.
        m.feed = invalid
        m.problem = "This TV is disconnected from your hub"
    else if m.updatedAt <> invalid
        m.problem = "Not updating since " + clockText(m.updatedAt)
    else
        m.problem = "Can't reach your hub yet, trying again every minute"
    end if
    draw()
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if press and key = "OK" and m.task <> invalid
        m.task.refresh = true
        return true
    end if
    return false
end function

' ---------- drawing ----------
sub draw()
    m.panels.visible = m.feed <> invalid
    feed = m.feed
    if feed = invalid
        feed = { projects: [], working: [] }
        m.count.text = ""
        m.countText.text = ""
        m.say.text = m.problem
    else
        needs = whole(feed.needs_you)
        m.count.text = needs.ToStr()
        if needs = 0
            m.countText.text = "all clear"
            m.countText.color = m.color.cyan
        else
            m.countText.text = plural(needs, "needs you", "need you")
            m.countText.color = m.color.gold
        end if
        m.say.text = summary(needs, listOf(feed.projects))
    end if
    drawRing(listOf(feed.projects))
    if m.feed <> invalid then drawPanels(feed, whole(feed.needs_you))
    drawLab(feed.lab)
    drawStatus()
end sub

function summary(needs as integer, projects as object) as string
    running = 0
    for each project in projects
        running = running + whole(project.working)
    end for
    text = "Nothing needs you."
    if needs > 0 then text = needs.ToStr() + plural(needs, " thing needs you.", " things need you.")
    if running = 0 then return text + " No AI is working right now."
    return text + " " + running.ToStr() + plural(running, " AI job is running.", " AI jobs are running.")
end function

sub drawRing(projects as object)
    clear(m.slices)
    total = projects.Count()
    if total > 12 then total = 12
    busy = false
    for i = 0 to total - 1
        project = projects[i]
        needs = whole(project.needs)
        working = whole(project.working)
        stuck = whole(project.stuck)
        slice = total.ToStr() + "-" + i.ToStr()

        color = m.color.quiet
        if needs > 0
            color = m.color.gold
        else if stuck > 0
            color = m.color.coral
        else if working > 0
            color = m.color.cyan
        end if
        lit = needs > 0 or stuck > 0 or working > 0
        if lit then addArt(m.slices, "lit-" + slice, color) else addArt(m.slices, "dim-" + slice, color)
        ' Gold or coral wins the big arc, so work going on there gets a thin one of its own.
        if working > 0 and needs + stuck > 0 then addArt(m.slices, "work-" + slice, m.color.cyan)
        if working > 0 then busy = true

        angle = i * 6.283185 / total
        labelColor = m.color.mist
        if lit then labelColor = m.color.ice
        addProjectName(words(project.name), needs + stuck, angle, labelColor, color)
    end for
    ' With 7, 8 or many projects a name sits where the top lines would run, so those stay short.
    m.topLine = "top"
    if total = 7 or total = 8 or total > 9 then m.topLine = "short"
    ' The inner bands only turn while an AI really is working.
    if busy <> m.busy
        m.busy = busy
        command = "stop"
        if busy then command = "start"
        m.top.findNode("turnA").control = command
        m.top.findNode("turnB").control = command
    end if
end sub

sub addProjectName(name as string, count as integer, angle as float, color as string, countColor as string)
    x = m.center + 300 * sin(angle)
    y = m.center - 300 * cos(angle)
    label = m.slices.createChild("LayoutGroup")
    label.layoutDirection = "horiz"
    label.itemSpacings = [12]
    label.vertAlignment = "center"
    label.horizAlignment = "center"
    if sin(angle) > 0.2 then label.horizAlignment = "left"
    if sin(angle) < -0.2 then label.horizAlignment = "right"
    label.translation = [x, y - 6 * cos(angle)]
    parts = [[name, color]]
    if count > 0 then parts.push([count.ToStr(), countColor])
    for each part in parts
        text = label.createChild("Label")
        text.font = font(500, 32)
        text.color = part[1]
        text.text = part[0]
    end for
end sub

' ---------- panels ----------
sub drawPanels(feed as object, needs as integer)
    waiting = []
    for each project in listOf(feed.projects)
        if whole(project.needs) > 0 then waiting.push(project)
    end for
    color = m.color.cyan
    if needs > 0 then color = m.color.gold
    panel = startPanel("needs", "Needs you", color)
    y = 68
    if needs = 0 then y = quietLine(panel, "Nothing right now", y)
    for i = 0 to lesser(waiting.Count(), 4) - 1
        addText(panel, words(waiting[i].name), 24, y, 300, 500, 36, m.color.bright)
        addText(panel, whole(waiting[i].needs).ToStr(), 324, y, 72, 500, 36, m.color.gold, "right")
        y = y + 50
    end for
    finishPanel(panel, y, color, "left-" + m.topLine)

    working = listOf(feed.working)
    panel = startPanel("working", "Working now", m.color.cyan)
    y = 68
    if working.Count() = 0 then y = quietLine(panel, "Nothing running", y)
    for i = 0 to lesser(working.Count(), 2) - 1
        by = words(working[i].who)
        if words(working[i].project) <> "" then by = by + ", " + words(working[i].project)
        y = twoLines(panel, jobTitle(working[i]), by, y, 2)
    end for
    finishPanel(panel, y, m.color.cyan, "right-" + m.topLine)

    deadlines = listOf(feed.deadlines)
    panel = startPanel("dates", "Deadlines", m.color.cyan)
    y = 68
    if deadlines.Count() = 0 then y = quietLine(panel, "Nothing coming up", y)
    for i = 0 to lesser(deadlines.Count(), 3) - 1
        title = words(deadlines[i].title)
        if title = "" then title = words(deadlines[i].project)
        y = twoLines(panel, title, deadlineText(words(deadlines[i].date)), y, 1)
    end for
    finishPanel(panel, y, m.color.cyan, "left-low")

    upNext = listOf(feed.next)
    panel = startPanel("upNext", "Next", m.color.cyan)
    y = 68
    if upNext.Count() = 0 then y = quietLine(panel, "Nothing waiting", y)
    for i = 0 to lesser(upNext.Count(), 3) - 1
        y = twoLines(panel, jobTitle(upNext[i]), words(upNext[i].project), y, 1)
    end for
    finishPanel(panel, y, m.color.cyan, "right-low")
end sub

function startPanel(id as string, title as string, color as string) as object
    panel = m.top.findNode(id)
    clear(panel)
    glass = panel.createChild("Poster")
    glass.uri = "pkg:/images/panel.png"
    glass.width = 420
    addText(panel, title, 24, 14, 372, 500, 32, color)
    return panel
end function

function quietLine(panel as object, text as string, y as integer) as integer
    addText(panel, text, 24, y, 372, 500, 36, m.color.mist)
    return y + 50
end function

' A title with a quiet line under it. Returns where the next one starts.
function twoLines(panel as object, title as string, under as string, y as integer, lines as integer) as integer
    label = addText(panel, title, 24, y, 372, 500, 36, m.color.bright)
    if lines > 1
        label.height = 0
        label.wrap = true
        label.maxLines = lines
        label.lineSpacing = 0
        y = y + label.boundingRect().height
    else
        y = y + 44
    end if
    addText(panel, under, 24, y - 4, 372, 500, 30, m.color.mist)
    return y + 44
end function

' Glass to fit the text, two corner brackets, and the line back to the ring.
sub finishPanel(panel as object, bottom as integer, color as string, line as string)
    tall = bottom + 18
    panel.getChild(0).height = tall
    bar(panel, 0, 0, 34, 2, color)
    bar(panel, 0, 0, 2, 34, color)
    bar(panel, 386, tall - 2, 34, 2, color)
    bar(panel, 418, tall - 34, 2, 34, color)
    picture = panel.createChild("Poster")
    picture.uri = "pkg:/images/line-" + line + ".png"
    picture.width = 240
    picture.height = 70
    if right(line, 3) = "low" then picture.height = 240
    picture.blendColor = color
    x = 416
    if left(line, 5) = "right" then x = -236
    picture.translation = [x, 36]
    knot = 417
    if x < 0 then knot = -4
    bar(panel, knot, 36, 8, 8, color)
end sub

sub bar(parent as object, x as integer, y as integer, width as integer, height as integer, color as string)
    piece = parent.createChild("Rectangle")
    piece.translation = [x, y]
    piece.width = width
    piece.height = height
    piece.color = color
end sub

function lesser(a as integer, b as integer) as integer
    if a < b then return a
    return b
end function

sub drawLab(lab as object)
    clear(m.lab)
    if lab = invalid then return
    ' The HP reports every 5 minutes. After 15 of silence, don't claim anything is up.
    age = CreateObject("roDateTime").AsSeconds() - isoSeconds(words(lab.reported_at))
    old = m.config.mode = "live" and age > 900
    line = m.lab.createChild("LayoutGroup")
    line.layoutDirection = "horiz"
    line.vertAlignment = "center"
    gaps = []
    for each app in listOf(lab.apps)
        gaps.append([14, 44])
    end for
    line.itemSpacings = gaps
    line.translation = [0, 25]
    for each app in listOf(lab.apps)
        dot = line.createChild("Poster")
        dot.uri = "pkg:/images/dot.png"
        dot.width = 20
        dot.height = 20
        text = line.createChild("Label")
        text.font = font(500, 30)
        text.color = m.color.mist
        text.text = words(app.name)
        if old
            dot.blendColor = m.color.quiet
        else if app.up = true
            dot.blendColor = m.color.cyan
        else
            dot.blendColor = m.color.coral
            text.text = text.text + " is down"
            text.color = m.color.coral
        end if
    end for
    if old
        text = line.createChild("Label")
        text.font = font(500, 30)
        text.color = m.color.mist
        text.text = "Lab not reporting"
    end if
end sub

sub drawStatus()
    m.status.color = m.color.mist
    if m.config.mode <> "live"
        m.status.text = "Sample data"
        m.status.color = m.color.coral
    else if m.problem <> ""
        m.status.text = m.problem
        if m.updatedAt <> invalid then m.status.color = m.color.coral
        if m.feed = invalid then m.status.text = "" ' already said in the middle of the screen
    else
        m.status.text = "Updated " + clockText(m.updatedAt)
    end if
end sub
