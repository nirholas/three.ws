# Where these recordings come from

**`onerr_sample.insv`** and **`x5_indexed.insv`**: short recordings from an Insta360 ONE R (firmware v2.0.0) and an Insta360 X5 (firmware v1.11.6). Copied from the `test/fixtures/thirdparty/insta360py/` folder of GyroView, where the first is called `sample.insv`. MIT License, in [LICENSE.insta360py](LICENSE.insta360py).

**`x3_trailer_only.insv`**: the data at the end of `VID_20231218_150323_00_022.insv`, recorded with an Insta360 X3 by Maham Riaz, Jinyue Guo and Alexander Refsum Jensenius. From [Zenodo record 21611765](https://zenodo.org/records/21611765), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes made here:

- the video and the preview picture are left out
- the serial number of the camera is replaced
- only the first 3000 motion readings and 200 exposure readings are kept

The camera names say what recorded the files. Insta360 has no part in this project.
