// A ney line with quarter tones (63.5, 70.5) over a pad that holds the plain notes a quarter tone away
setcpm(60)

stack(
  s("darbuka_doum ~ darbuka_tek ~ darbuka_doum darbuka_tek ~ ~").gain(.6),
  note("<[60,63,67] [58,63,70]>").s("sawtooth").lpf(800).attack(.4).release(.8).gain(.3),
  note("<[72 ~ 75.5 77 ~ 75.5 ~ 72] [79 ~ 77 75.5 ~ 75.5 72 ~]>").s("ney").gain(.8)
)
