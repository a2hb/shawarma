extends Node
## Plays the game files of one Shawarma track in Godot 4.3 or later.
##
## 1. Put the unzipped folder in your project, for example in res://tavern_night.
##    Leave out its "unity" and "web" folders.
## 2. Add a Node to your scene, put this script on it and set `folder` to that folder.
## 3. From your game:
##      $Music.set_level("tense")   # calm, tense or fight: changes on the next bar
##      $Music.play("Boss")         # a track with scenes: changes scene on the next bar
##      $Music.play_short("win")    # win, lose, pickup or levelup
##      $Music.stop()

## The folder with track.json in it.
@export_dir var folder := "res://tavern_night"
## Start with the scene.
@export var autoplay := true
## The level it starts at.
@export var level := "calm"
## The audio bus that plays the music and the short sounds.
@export var bus := &"Master"

const DUCK_DB := -6.0 # the music is this much quieter under a short sound

var _music := AudioStreamPlayer.new()
var _short := AudioStreamPlayer.new()
var _stream := AudioStreamInteractive.new()
var _list: Dictionary = {}
var _clips: Dictionary = {} # name -> place in _stream
var _track: Dictionary = {}
var _want := 0  # the clip we want to hear
var _asked := 0 # the clip Godot was last asked for


func _ready() -> void:
	add_child(_music)
	add_child(_short)
	_music.bus = bus
	_short.bus = bus
	_list = (load(folder + "/track.json") as JSON).data
	_build()
	_track = _list["tracks"][0]
	if autoplay:
		play()


## Starts a track, or changes to it on the next bar. No name: the first one.
func play(track_name := "") -> void:
	for t: Dictionary in _list["tracks"]:
		if track_name in [t["name"], t["title"], ""]:
			_track = t
			break
	_want = _clip_of(_track)
	if not _music.playing:
		_stream.initial_clip = _clips.get("intro:" + _track["name"], _want)
		_asked = _stream.initial_clip
		_music.play()


## "calm", "tense" or "fight". Changes on the next bar and keeps the place in the music.
func set_level(level_name: String) -> void:
	level = level_name
	_want = _clip_of(_track)


## "win", "lose", "pickup" or "levelup". Win and lose end the music on the next beat; play() starts it again.
func play_short(short_name: String) -> void:
	for s: Dictionary in _list["stingers"]:
		if s["name"] != short_name:
			continue
		var clip: int = _clips.get("short:" + short_name, -1)
		if clip >= 0 and _music.playing and _want != clip:
			_want = clip
		else:
			_short.stream = _load(s["file"])
			_short.play()


func stop() -> void:
	_music.stop()


func _process(delta: float) -> void:
	var quiet := DUCK_DB if _short.playing else 0.0
	_music.volume_db = move_toward(_music.volume_db, quiet, 60.0 * delta)
	if not _music.playing:
		return
	var playback := _music.get_stream_playback() as AudioStreamPlaybackInteractive
	# a change back to the clip that still plays waits until the last change is done
	if _want != _asked and _want != playback.get_current_clip_index():
		playback.switch_to_clip(_want)
		_asked = _want


func _clip_of(track: Dictionary) -> int:
	var by_level: String = track["name"] + ":" + level
	return _clips.get(by_level, _clips[track["name"]])


func _load(file: String) -> AudioStreamOggVorbis:
	return load(folder + "/" + file + ".ogg") as AudioStreamOggVorbis


## One stream that holds every clip, with a rule for each change between two of them.
func _build() -> void:
	var clips: Array[Dictionary] = []
	for t: Dictionary in _list["tracks"]:
		if t["intro"]["file"] != "":
			clips.append({ name = "intro:" + t["name"], kind = "intro", track = t, stream = _load(t["intro"]["file"]) })
		if t["levels"].is_empty():
			clips.append({ name = t["name"], kind = "track", track = t, stream = _music_of(t, t["file"]) })
		for l: Dictionary in t["levels"]:
			clips.append({ name = t["name"] + ":" + l["name"], kind = "track", track = t, stream = _music_of(t, l["mix"]) })
	for s: Dictionary in _list["stingers"]:
		if s["stop"]:
			clips.append({ name = "short:" + s["name"], kind = "short", track = {}, stream = _load(s["file"]) })

	_stream.clip_count = clips.size()
	for i in clips.size():
		_clips[clips[i].name] = i
		_stream.set_clip_name(i, clips[i].name)
		_stream.set_clip_stream(i, clips[i].stream)
	for t: Dictionary in _list["tracks"]:
		if not t["levels"].is_empty():
			_clips[t["name"]] = _clips[t["name"] + ":" + t["levels"][0]["name"]]
	for i in clips.size():
		for k in clips.size():
			if i != k:
				_add_change(i, k, clips[i], clips[k])
	_music.stream = _stream


func _add_change(i: int, k: int, from: Dictionary, to: Dictionary) -> void:
	var from_time := AudioStreamInteractive.TRANSITION_FROM_TIME_NEXT_BAR
	var to_time := AudioStreamInteractive.TRANSITION_TO_TIME_START
	var fade := AudioStreamInteractive.FADE_OUT
	var beats := 0.5
	if to.kind == "short":
		from_time = AudioStreamInteractive.TRANSITION_FROM_TIME_NEXT_BEAT
	elif from.kind == "intro":
		# the intro plays to its end, then the music starts on the next sample
		from_time = AudioStreamInteractive.TRANSITION_FROM_TIME_END
		fade = AudioStreamInteractive.FADE_DISABLED
	elif from.kind == "short":
		from_time = AudioStreamInteractive.TRANSITION_FROM_TIME_IMMEDIATE
	elif from.track["name"] == to.track["name"]:
		# another level of the same track: the same bar of it, one fades into the other
		to_time = AudioStreamInteractive.TRANSITION_TO_TIME_SAME_POSITION
		fade = AudioStreamInteractive.FADE_CROSS
	_stream.add_transition(i, k, from_time, to_time, fade, beats)


## A track's file, with its tempo and its loop set.
func _music_of(track: Dictionary, file: String) -> AudioStreamOggVorbis:
	var stream := _load(file)
	var beats: float = track["bars"] * _list["beats_per_bar"]
	# from the length in samples, so the loop ends on the exact sample
	stream.bpm = beats * 60.0 * _list["sample_rate"] / (track["frames"] + 0.5)
	stream.bar_beats = int(_list["beats_per_bar"])
	if not track["once"]:
		stream.beat_count = int(beats)
		stream.loop = true
	return stream
