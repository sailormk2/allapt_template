# allapt-template

**모두의 아파트 + AI** 미니앱 설치 템플릿입니다.
Pickle 앱이 외부 파일로 미니앱을 만들 때 이 파일들을 그대로 받아 쓰고, 처음 실행할 때 상단 `⋯` 메뉴의 **신뢰하기**를 한 번 누르면 됩니다.

- 서비스: https://modooapt.kr
- 받기 페이지(런처): https://modooapt.kr/miniapp
- 템플릿 ZIP: https://modooapt.kr/api/agent/miniapp-template.zip

이 저장소에는 계정 정보·비밀번호·세션·API 키 같은 개인 정보가 들어 있지 않습니다. 로그인과 단지 데이터는 설치한 사람이 각자 자기 계정으로 로그인한 뒤에만 불러옵니다.

## 파일과 SHA-256

| 파일 | 크기(B) | SHA-256 |
| --- | ---: | --- |
| `manifest.json` | 4518 | `107393c2d2ae23200ad8b0737fb332bcfed51f4a8b540736d512286c1328c369` |
| `index.html` | 12306 | `b108c94960894bdc7d20cf788e1a965135cff3d629125d46501a1aa302afea22` |
| `styles.css` | 23465 | `568f16346488d950378074851355a495e556e6f486704a20db2c6de6221ac703` |
| `app.js` | 27400 | `3e3f98c18f7e5cccabed26d0c911701d113ec1529878fc79ff56ba1189e319d4` |
| `app.py` | 13601 | `e41d2c6724dee1ab7cbd019503beb6fb790b2b54108ab3f1291fac07bd7fb93d` |
| `hero.png` | 1301363 | `5a22c41ea4f64c281a19d746d1dec78c349eb3cf6002df2537e6b05da03b7c0f` |
| `logo.png` | 109022 | `9fc9fb8e690ace5c449a0ea1e205726cb47397457800e4065446c76e6fb27579` |

받은 파일이 위와 같은지 직접 대조해 보세요:

```sh
sha256sum manifest.json index.html styles.css app.js app.py hero.png logo.png
```

(ZIP으로 받았으면 압축을 푼 폴더에서 위 명령을 돌리면 됩니다. 받기 페이지 `https://modooapt.kr/miniapp`의 SHA-256도 `8e2fe5f4a9f0cea1735c78aee945f2a2bd07db49da3528ccc6602415b60052bc` 입니다.)
