// Plays the game files of one Shawarma track in Unity 2021.3 or later.
//
// 1. Put the unzipped folder in Assets/Resources, for example Assets/Resources/tavern_night.
//    Leave out its "godot" and "web" folders and the .ogg files (the .wav files are the same music).
// 2. Add this script to a GameObject and set Folder to the name of that folder.
// 3. From your game:
//      music.SetLevel("tense");   // calm, tense or fight: changes on the next bar
//      music.Play("Boss");        // a track with scenes: changes scene on the next bar
//      music.PlayShort("win");    // win, lose, pickup or levelup
//      music.Stop();
using System;
using System.Collections.Generic;
using UnityEngine;

public class ShawarmaMusic : MonoBehaviour
{
    // track.json
    [Serializable] class TrackList { public int beats_per_bar; public int sample_rate; public Track[] tracks; public Sting[] stingers; }
    [Serializable] class Track { public string name; public string title; public int bars; public int frames; public bool once; public string file; public Layer[] levels; public Intro intro; }
    [Serializable] class Layer { public string name; public string layer; }
    [Serializable] class Intro { public string file; public int frames; }
    [Serializable] class Sting { public string name; public string file; public int frames; public string at; public bool stop; }

    // one track that plays: a source for each of its levels, all started at the same moment
    class Playing
    {
        public Track track;
        public double start;                        // when its first bar starts, on Unity's audio clock
        public double end = double.MaxValue;        // when it fades out
        public AudioSource intro;
        public readonly List<AudioSource> parts = new List<AudioSource>();
        public readonly List<float> volumes = new List<float>();
    }

    [Tooltip("The folder with track.json in it, inside Assets/Resources")]
    public string folder = "tavern_night";
    public bool playOnStart = true;
    [Tooltip("The level it starts at: calm, tense or fight")]
    public string level = "calm";
    [Range(0, 1)] public float volume = 1;

    const double Ahead = 0.1;       // a sound is asked for this many seconds before it starts
    const float LevelFade = 0.15f;  // seconds
    const float EndFade = 0.05f;    // seconds

    TrackList list;
    Playing now;
    readonly List<Playing> all = new List<Playing>();
    double levelAt;                 // when the new level starts
    double quietFrom, quietTo;      // the music is at half volume under a short sound
    float duck = 1;

    void Awake()
    {
        list = JsonUtility.FromJson<TrackList>(Resources.Load<TextAsset>(folder + "/track").text);
    }

    void Start()
    {
        if (playOnStart) Play();
    }

    /// <summary>Starts a track, or changes to it on the next bar. No name: the first one.</summary>
    public void Play(string trackName = "")
    {
        Track track = Array.Find(list.tracks, t => t.name == trackName || t.title == trackName) ?? list.tracks[0];
        if (now != null && now.track == track && !track.once) return;
        double soon = AudioSettings.dspTime + Ahead;
        bool fromSilence = now == null;
        double at = fromSilence ? soon : Next(now, soon, 1);
        End(at);

        var p = new Playing { track = track, start = at };
        if (fromSilence && track.intro.file != "")
        {
            p.intro = Source(track.intro.file, false);
            p.intro.PlayScheduled(at);
            p.start = at + Seconds(track.intro.frames);
        }
        if (track.levels.Length == 0) Add(p, track.file, 1);
        for (int i = 0; i < track.levels.Length; i++) Add(p, track.levels[i].layer, i <= LevelOf(track) ? 1 : 0);
        foreach (AudioSource s in p.parts) s.PlayScheduled(p.start);
        all.Add(p);
        now = p;
        levelAt = 0;
    }

    /// <summary>"calm", "tense" or "fight". Changes on the next bar.</summary>
    public void SetLevel(string levelName)
    {
        level = levelName;
        double soon = AudioSettings.dspTime;
        levelAt = now == null || soon < now.start ? 0 : Next(now, soon, 1);
    }

    /// <summary>"win", "lose", "pickup" or "levelup". Win and lose end the music; Play() starts it again.</summary>
    public void PlayShort(string shortName)
    {
        Sting s = Array.Find(list.stingers, x => x.name == shortName);
        if (s == null) return;
        double soon = AudioSettings.dspTime + Ahead / 4;
        double at = s.at == "beat" && now != null ? Next(now, soon, list.beats_per_bar) : soon;
        AudioSource source = Source(s.file, false);
        source.volume = volume;
        source.PlayScheduled(at);
        Destroy(source, (float)(at - AudioSettings.dspTime + Seconds(s.frames)) + 1);
        if (s.stop) End(at);
        else { quietFrom = at; quietTo = at + Seconds(s.frames); }
    }

    public void Stop()
    {
        End(AudioSettings.dspTime);
    }

    void Update()
    {
        double time = AudioSettings.dspTime;
        float step = Time.unscaledDeltaTime;
        duck = Mathf.MoveTowards(duck, time >= quietFrom && time < quietTo ? 0.5f : 1, step * 5);
        if (now != null && now.track.once && time > now.start + Seconds(now.track.frames)) End(time);

        for (int k = all.Count - 1; k >= 0; k--)
        {
            Playing p = all[k];
            float left = p.end == double.MaxValue ? 1 : Mathf.Clamp01(1 - (float)(time - p.end) / EndFade);
            if (p.intro != null) p.intro.volume = volume * duck * left;
            for (int i = 0; i < p.parts.Count; i++)
            {
                if (p == now && time >= levelAt)
                    p.volumes[i] = Mathf.MoveTowards(p.volumes[i], i <= LevelOf(p.track) ? 1 : 0, step / LevelFade);
                p.parts[i].volume = volume * duck * left * p.volumes[i];
            }
            if (left > 0) continue;
            if (p.intro != null) Destroy(p.intro);
            foreach (AudioSource s in p.parts) Destroy(s);
            all.RemoveAt(k);
        }
    }

    double Seconds(int frames) { return (double)frames / list.sample_rate; }

    // the next bar line (perBar 1) or beat (perBar 4) of the track that plays, at `time` or after it
    double Next(Playing p, double time, int perBar)
    {
        if (time <= p.start) return p.intro != null ? p.start : time;
        double length = Seconds(p.track.frames) / p.track.bars / perBar;
        return p.start + Math.Ceiling((time - p.start) / length) * length;
    }

    // the track that plays fades out from `at`
    void End(double at)
    {
        if (now == null) return;
        now.end = at;
        now = null;
    }

    int LevelOf(Track track)
    {
        return Math.Max(0, Array.FindIndex(track.levels, l => l.name == level));
    }

    void Add(Playing p, string file, float partVolume)
    {
        AudioSource s = Source(file, !p.track.once);
        s.volume = volume * partVolume;
        p.parts.Add(s);
        p.volumes.Add(partVolume);
    }

    AudioSource Source(string file, bool loop)
    {
        AudioSource s = gameObject.AddComponent<AudioSource>();
        s.clip = Resources.Load<AudioClip>(folder + "/" + file);
        s.loop = loop;
        s.playOnAwake = false;
        s.spatialBlend = 0; // the same everywhere in the game
        s.volume = volume;
        return s;
    }
}
