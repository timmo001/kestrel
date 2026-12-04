A small fix for detection, which came in 0.7.11.

## Detection

- When the detector loads its model on an Intel GPU, the GPU's compiler prints how many warnings it raised, such as "105 warnings generated". Kestrel no longer logs these as warnings or shows them in Activity as a problem with the detector.
