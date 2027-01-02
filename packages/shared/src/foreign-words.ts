/**
 * Слова на упаковках привозных товаров → код ԱՏԳ ԱԱ. В больших базах миллионы товаров названы только по-английски,
 * по-французски, по-сербски: «Grapefruit juice», «Jus de pomme», «Sok od jabuke».
 *
 * Строка: код | главное слово в конце (английский, немецкий, турецкий) | главное слово в начале (французский, итальянский,
 * испанский, польский, сербский). Слова в единственном числе и без знаков над буквами; «~» перед кодом: слово бывает
 * и вкусом, и самим товаром, поэтому код только подсказывается.
 */
export const FOREIGN_WORDS = `
0201|beef steak,ground beef,minced beef|
0203|pork chop,pork loin|
0207|chicken breast,chicken fillet,chicken thigh,chicken wing,chicken drumstick,ground turkey,turkey breast,whole chicken|filet de poulet,blanc de poulet,escalope de poulet,cuisse de poulet,petto di pollo,pechuga de pollo,filet de dinde,escalope de dinde
0210|bacon,prosciutto,jerky,serrano ham,parma ham|jambon cru,jambon serrano,jamon serrano,prosciutto crudo,lardon,prsut,slanina
0304|fish fillet,salmon fillet,cod fillet,white fish|filet de saumon,filet de cabillaud,filet de colin,filetti di merluzzo
0305|smoked salmon,smoked trout,smoked fish|saumon fume,truite fumee,salmone affumicato,salmon ahumado
0306|shrimp,prawn,crab,lobster|crevette,gamberi,gamberetti,camaron,gamba
0307|squid,mussel,octopus,calamari|moule,poulpe
0401|milk,whole milk,skim milk,skimmed milk,lowfat milk,milch,vollmilch,whipping cream,heavy cream,sahne,sut,half half|lait,lait entier,lait demi ecreme,latte intero,latte fresco,latte parzialmente scremato,leche,leche entera,mleko,mlijeko,creme fraiche,creme liquide,creme entiere,panna da cucina,nata para cocinar
0402|condensed milk,evaporated milk,powdered milk,milk powder,kondensmilch|lait concentre,lait en poudre,leche condensada,leche evaporada,kondenzovano mleko
0403|yogurt,yoghurt,kefir,buttermilk,sour cream,joghurt,jogurt,yogurt drink,ayran,matsoni,smetana,skyr|yaourt,jogurt,smietana,kisela pavlaka,kiselo mleko,lait fermente,lait ribot,creme aigre,yogur,panna acida
0405|butter,unsalted butter,salted butter,ghee,tereyagi|beurre,beurre doux,beurre demi sel,burro,mantequilla,maslo,maslac
0406|cheese,cheddar,mozzarella,parmesan,gouda,camembert,brie,feta,ricotta,mascarpone,emmental,gruyere,provolone,halloumi,burrata,cottage cheese,cream cheese,goat cheese,quark,kase,frischkase,peynir,kasar,suluguni,tvorog|fromage,fromage blanc,comte,roquefort,raclette,mozzarella,parmigiano,pecorino,gorgonzola,grana padano,formaggio,queso,twarog,kackavalj
0407|egg,eggs,free range egg,eier,yumurta|oeuf,uova,huevo,jaja,jaje
~0406|ser|sir,ser
0409|honey,honig,cicek bali,suzme bal|miel,miele,miod
~0409|bal|med
0710|frozen vegetable,frozen spinach,frozen pea,frozen broccoli,frozen corn,mixed vegetable|legumes surgeles
0712|dried mushroom,dried onion|champignons seches
0713|lentil,chickpea,split pea,black bean,pinto bean,kidney bean,red lentil,linsen,kichererbsen,mercimek,nohut|lentille,pois chiche,haricot sec,lenteja,garbanzo,lenticchie,ceci,soczewica,sociva
0801|cashew,brazil nut,desiccated coconut|noix de cajou,anacardi,anacardo,noix de coco rapee
0802|walnut,almond,hazelnut,pistachio,macadamia,pecan,walnuss,mandel,haselnuss,findik,ceviz,badem|noix de grenoble,cerneaux de noix,noisette,amande,pistache,mandorle,nocciole,pistacchi,almendra,avellana,nuez
~0803|banana|banane,banan
0804|date,medjool date,fig,avocado,guacamole|datte,figue,datteri,datil
0806|raisin,sultana,rosinen|raisin sec,uvetta,uva pasa,rodzynki
0811|frozen berry,frozen strawberry,frozen mango,frozen blueberry,frozen fruit,frozen raspberry|fruits rouges surgeles
0813|dried apricot,prune,dried cranberry,dried fruit,dried mango,trockenfruchte|pruneau,abricot sec,abricots secs,fruits secs,suszone sliwki
0901|coffee,ground coffee,coffee bean,espresso,kaffee,kahve,kaffeebohnen|cafe,cafe moulu,cafe en grain,caffe,kawa,kafa,cafe grains
0902|tea,black tea,green tea,earl grey,schwarztee,gruner tee,cay|tea,tea vert,tea noir,te verde,te negro,herbata,caj,te
0904|black pepper,paprika,ground pepper,peppercorn,chili powder,cayenne,pfeffer|poivre,poivre noir,piment doux,pepe nero,pimienta,pimenton,pieprz,biber
0905|vanilla bean|gousse de vanille
0906|cinnamon,ground cinnamon,zimt,tarcin|cannelle,cannella,canela,cynamon,cimet
0909|cumin,coriander seed|cumin,comino
0910|turmeric,oregano,thyme,ground ginger,curry powder,seasoning,spice,spice mix,garam masala,bay leaf,herbes de provence|curcuma,herbes de provence,epice,spezie,especias,przyprawa,zacin
1005|popping corn|mais a pop corn
1006|rice,basmati rice,jasmine rice,brown rice,white rice,reis,pirinc|riz,riz basmati,riz thai,riso,riso arborio,riso carnaroli,arroz,ryz,pirinac
1008|quinoa,buckwheat,millet,chia seed|quinoa,sarrasin,grano saraceno
1101|flour,all purpose flour,wheat flour,bread flour,weizenmehl,mehl|farine,farine de ble,farina,harina,maka,brasno
1102|corn flour,rye flour,almond flour,cornmeal,maize flour|farine de mais,farina di mais
1103|semolina,couscous,griess|semoule,couscous,semola
1104|oat,rolled oat,oatmeal,porridge,haferflocken|flocon d avoine,flocons d avoine,avena,copos de avena,ovsene pahuljice
1108|corn starch,cornstarch,potato starch,starch|fecule,maizena,amido,skrob
1207|sesame seed,poppy seed,flax seed,flaxseed|graines de sesame,graines de lin,graines de chia
1211|herbal tea,chamomile tea,peppermint tea,krauter tee,krautertee|infusion,tisane,camomille,infuso,camomilla,manzanilla
1509|olive oil,extra virgin olive oil,virgin olive oil,olivenol,zeytinyagi|huile d olive,huile olive,olio di oliva,olio extra vergine,olio extravergine,aceite de oliva,aceite oliva,oliwa,maslinovo ulje
1512|sunflower oil,sonnenblumenol,aycicek yagi|huile de tournesol,huile tournesol,olio di girasole,aceite de girasol,olej slonecznikowy,suncokretovo ulje
1513|coconut oil|huile de coco,olio di cocco,aceite de coco
1514|canola oil,rapeseed oil,rapsol|huile de colza,olej rzepakowy
1515|corn oil,sesame oil,avocado oil,flaxseed oil|huile de sesame,huile de lin
1507|vegetable oil,soybean oil|huile de soja
1517|margarine,vegetable oil spread|margaryna,margarin
1601|sausage,salami,hot dog,frankfurter,pepperoni,chorizo,bratwurst,wurst,bologna,mortadella,sucuk,sosis|saucisse,saucisson,salame,salami,salchicha,salchichon,chorizo,kielbasa,parowki,kobasica,virsla,merguez,chipolata,mortadella,boudin
1602|ham,cooked ham,meatball,chicken nugget,pulled pork,corned beef,schinken,pate,foie gras,meatloaf,luncheon meat|jambon,jambon blanc,jambon cuit,rillette,rillettes,terrine,pate de campagne,foie gras,bloc de foie gras,confit de canard,prosciutto cotto,jamon cocido,szynka,pasztet,pasteta,sunka,nugget,cordon bleu
1604|tuna,sardine,anchovy,mackerel,caviar,fish stick,surimi,thunfisch,hering,ton baligi|thon,sardine,maquereau,anchois,surimi,tarama,oeufs de saumon,tonno,acciughe,atun,sardina,anchoa,tunczyk,sledz,tunjevina,skumbrija
1701|sugar,cane sugar,brown sugar,powdered sugar,icing sugar,granulated sugar,vanilla sugar,zucker,puderzucker|sucre,sucre de canne,sucre en poudre,cassonade,zucchero,zucchero di canna,azucar,cukier,secer
1702|maple syrup,agave syrup,glucose syrup,dextrose,ahornsirup|sirop d erable,sirop d agave
1704|candy,gummy bear,gummy,gummies,lollipop,chewing gum,gum,marshmallow,caramel candy,toffee,fudge,licorice,jelly bean,white chocolate,hard candy,mint candy,bonbon,fruchtgummi,gummibarchen,kaugummi,lokum,jellybeans,nougat,mints|bonbon,bonbons,chewing gum,guimauve,nougat,chocolat blanc,caramelle,caramelo,cukierki,guma do zucia,zelki,bombone,zvakaca guma,zvake,cioccolato bianco,reglisse
1805|cocoa,cocoa powder,unsweetened cocoa,kakao,backkakao|cacao en poudre,cacao amaro,cacao en polvo
1806|chocolate,milk chocolate,dark chocolate,chocolate bar,hot chocolate,chocolate spread,hazelnut spread,chocolate candy,chocolate chip,truffle,praline,schokolade,vollmilchschokolade,zartbitterschokolade,cikolata,chocolate covered almond,chocolate egg,hot cocoa|chocolat,chocolat noir,chocolat au lait,pate a tartiner,oeuf en chocolat,cioccolato,cioccolato fondente,cioccolato al latte,crema alle nocciole,crema spalmabile,chocolate con leche,chocolate negro,czekolada,cokolada,praline,cioccolatini
1901|infant formula,baby formula,cake mix,brownie mix,pancake mix,muffin mix,cookie mix,baby cereal|lait infantile,lait de croissance,lait 1er age,preparation pour gateau
1902|pasta,spaghetti,penne,fusilli,macaroni,noodle,ramen,ravioli,tortellini,lasagna,lasagne,gnocchi,linguine,fettuccine,rigatoni,farfalle,tagliatelle,vermicelli,orzo,macaroni cheese,mac cheese,nudeln,spatzle,makarna,eriste,dumpling|pates,spaghetti,coquillettes,tagliatelle,ravioli,lasagne,gnocchi,tortellini,pasta,fideos,macarrones,makaron,testenina,rezanci,penne,fusilli,rigatoni,linguine,farfalle,vermicelles,nouilles
1904|cereal,breakfast cereal,corn flake,granola,muesli,popcorn,rice cake,puffed rice,bran flake,granola bar,cereal bar,cornflakes,musli,knuspermusli|cereales,muesli,barre de cereales,galettes de riz,cereali,gallette di riso,platki,platki kukurydziane,kokice,musli
1806|chocolate bonbon,bonbon chocolate|bombon de chocolate,bombones de chocolate,bonbon au chocolat,bonbons de chocolat,praline de chocolat
1905|bread,white bread,wheat bread,rye bread,brown bread,sourdough,sourdough bread,cookie,biscuit,cracker,cake,wafer,croissant,pretzel,bagel,bun,muffin,brownie,pie,donut,doughnut,tortilla,flour tortilla,corn tortilla,pita,pita bread,rusk,breadstick,bread stick,pastry,waffle,pancake,toast,cheesecake,pizza,cupcake,graham cracker,saltine,shortbread,gingerbread,brot,vollkornbrot,brotchen,keks,kekse,kuchen,waffel,waffeln,knackebrot,ekmek,biskuvi,gofret,kraker,kek,simit,pizza dough,pie crust,crouton,panettone,stollen,cookie dough,wafer bar|pain,pain de mie,pain complet,baguette,brioche,biscuit,biscuits,sable,sables,galette,gateau,gateaux,madeleine,madeleines,croissant,tarte,tartelette,crepe,crepes,gaufre,gaufrette,biscotte,biscottes,pizza,quiche,cake,cookies,pane,biscotti,grissini,crackers,focaccia,panettone,pandoro,taralli,torta,wafer,pan,pan de molde,galletas,galleta,bizcocho,magdalenas,tostadas,chleb,bulka,ciastka,ciasteczka,herbatniki,krakersy,wafelek,hleb,keks,biskvit,napolitanke,vafel,kroasan,integralni hleb,cantuccini,pain d epices,moelleux,muffins
2001|pickle,pickled cucumber,dill pickle,gherkin,caper,gewurzgurken,tursu|cornichon,cornichons,capre,cetrioli,pepinillos,ogorki,kiseli krastavci,ajvar
2002|tomato paste,tomato puree,crushed tomato,diced tomato,peeled tomato,canned tomato,passata,tomatenmark,salca|concentre de tomate,double concentre de tomates,puree de tomate,tomates pelees,pulpe de tomate,passata,polpa di pomodoro,pomodori pelati,concentrato di pomodoro,tomate triturado,tomate frito,koncentrat pomidorowy,pelat
2004|french fry,french fries,hash brown,tater tot,sweet potato fries,pommes frites|frites,patatine fritte congelate,pommes duchesse,pommes noisettes
2005|eggplant caviar,aubergine caviar,squash caviar,zucchini caviar|caviar d aubergine,caviar d aubergines,caviar de courgettes
1905|chocolate chip,chocolate chip cookie,choc chip|
2005|potato chip,chip,crisp,potato crisp,olive,green olive,black olive,kalamata olive,sweet corn,green bean,green pea,baked bean,sauerkraut,hummus,cips,zeytin,kartoffelchips,kettle chip,artichoke heart|chips,olive,olives,olives vertes,olives noires,mais doux,petits pois,haricots verts,choucroute,houmous,ratatouille,patatine,olive verdi,aceitunas,aceituna,patatas fritas,papas fritas,chipsy,oliwki,cips,masline,kukuruz secerac,mais dolce,taboule
2007|jam,strawberry jam,raspberry jam,marmalade,fruit spread,preserve,jelly,grape jelly,apricot jam,konfiture,marmelade,erdbeerkonfiture,fruchtaufstrich,applesauce,apple sauce,recel|confiture,confitures,gelee,compote de pommes,compote,confettura,marmellata,mermelada,dzem,powidla,dzem od,marmelada,pekmez
2008|peanut,roasted peanut,salted peanut,peanut butter,almond butter,mixed nut,nut butter,sunflower seed,pumpkin seed,trail mix,peach half,peach slice,pineapple chunk,pineapple slice,fruit cocktail,canned peach,fruit cup,erdnuss,erdnusse,erdnussbutter,studentenfutter,cekirdek,roasted almond,salted cashew,roasted cashew,mandarin orange|cacahuete,cacahuetes,beurre de cacahuete,beurre de cacahuetes,graines de courge,graines de tournesol,ananas en tranches,peches au sirop,arachidi,burro di arachidi,semi di zucca,cacahuetes,crema de cacahuete,orzeszki,orzeszki ziemne,kikiriki,puter od kikirikija
2009|juice,apple juice,orange juice,grape juice,grapefruit juice,pomegranate juice,cranberry juice,lemon juice,lime juice,tomato juice,carrot juice,cherry juice,pineapple juice,fruit juice,saft,apfelsaft,orangensaft,traubensaft,multivitaminsaft,tomatensaft,orangennektar|jus,jus de fruits,jus de pomme,jus d orange,jus multifruits,pur jus,succo,succo di frutta,zumo,jugo,sok,sok jablkowy,sok pomaranczowy
2101|instant coffee,coffee mix,cappuccino mix,loslicher kaffee|cafe soluble,cafe instantane,caffe solubile,cafe soluble,instant kafa,kawa rozpuszczalna,chicoree
2102|yeast,dry yeast,instant yeast,baking powder,nutritional yeast,hefe,trockenhefe,backpulver|levure,levure chimique,levure de boulanger,lievito,levadura,drozdze,proszek do pieczenia,prasak za pecivo,kvasac
2103|sauce,ketchup,mayonnaise,mayo,mustard,dijon mustard,soy sauce,bbq sauce,barbecue sauce,hot sauce,pasta sauce,marinara sauce,salsa,pesto,salad dressing,dressing,ranch dressing,vinaigrette,marinade,gravy,alfredo sauce,teriyaki sauce,sriracha,fish sauce,horseradish,senf,mayonnaise,sosse,sojasosse,tkemali,adjika,adjica,curry sauce,sos,mayonez,hardal,dip,relish,tahini sauce|sauce,moutarde,moutarde de dijon,mayonnaise,ketchup,vinaigrette,pesto,sauce soja,sauce tomate,salsa,sugo,ragu,maionese,senape,mostaza,mayonesa,salsa de soja,sos,musztarda,majonez,majonez,senf,kecap,sos od
2104|soup,chicken soup,tomato soup,vegetable soup,broth,chicken broth,bone broth,stock,chicken stock,bouillon,bouillon cube,baby food,suppe,tomatensuppe,bruhe,corba|soupe,veloute,bouillon,puree bebe,petit pot,zuppa,minestrone,brodo,sopa,caldo,gazpacho,zupa,rosol,barszcz,supa,corba,kocka za supu
2105|ice cream,vanilla ice cream,chocolate ice cream,sorbet,gelato,frozen yogurt,ice cream sandwich,ice pop,popsicle,frozen dessert,ice cream bar,ice cream cone,eskimo,speiseeis,eiscreme,dondurma,cookie dough ice cream|glace,creme glacee,glaces,sorbet,cone vanille,gelato,helado,lody,sladoled
2106|protein powder,whey protein,protein bar,protein shake,creatine,collagen,collagen peptide,multivitamin,vitamin,vitamin c,vitamin d3,omega 3,supplement,pre workout,bcaa,whey isolate,amino acid,gelatin dessert,tofu,coffee creamer,creamer,drink mix,syrup,sirup,eiweisspulver,pudding mix,magnesium,electrolyte|complement alimentaire,proteine whey,sirop,sirop de menthe,sirop de grenadine,tofu,sciroppo,integratore,proteina,vitamina,witamina,vitamin,sirup,sirop de fraise
2201|water,spring water,mineral water,sparkling water,drinking water,purified water,still water,natural mineral water,mineralwasser,wasser,maden suyu,ice cube|eau,eau minerale,eau de source,eau gazeuse,eau minerale naturelle,acqua,acqua minerale,agua,agua mineral,woda,woda mineralna,voda,mineralna voda
2202|energy drink,soft drink,soda,cola,lemonade,pear lemonade,iced tea,ice tea,nectar,kombucha,ginger ale,ginger beer,tonic water,tonic,root beer,flavored water,flavoured water,sports drink,fruit drink,juice drink,almond milk,oat milk,soy milk,coconut water,chocolate milk,smoothie,punch,limonade,eistee,energydrink,mandelmilch,haferdrink,gazoz,alcohol free beer,non alcoholic beer,oat drink,soya drink,almond drink,carbonated drink,fruit punch,vitamin water,milk drink,iced coffee,cold brew,smoothie drink,black tea drink|limonade,tea glace,nectar,soda,boisson,boisson energisante,boisson gazeuse,boisson aux fruits,lait d amande,lait de soja,boisson vegetale,boisson soja,boisson avoine,lait d avoine,eau aromatisee,te freddo,aranciata,bevanda,bebida,refresco,bebida de avena,bebida de soja,napoj,napoj gazowany,oranzada,lemoniada,energetski napitak,gazirano pice,ledeni caj,sirup sok,bezalkoholno pivo
2203|beer,lager,ale,ipa,stout,pilsner,pale ale,porter beer,bier,pils,weissbier,hefeweizen,bira|biere,biere blonde,birra,cerveza,piwo,pivo
2204|wine,red wine,white wine,rose wine,sparkling wine,champagne,prosecco,merlot,cabernet sauvignon,chardonnay,pinot noir,sauvignon blanc,riesling,saperavi,kindzmarauli,khvanchkara,tsinandali,mukuzani,wein,rotwein,sekt,sarap|vin,vin rouge,vin blanc,vin rose,champagne,cremant,bordeaux,vino,vino rosso,vino bianco,vino tinto,vino blanco,cava,wino,vino belo,vino crno,prosecco
2205|vermouth|vermouth
2206|cider,hard cider,apfelwein|cidre,sidra
2208|vodka,whisky,whiskey,rum,gin,brandy,cognac,tequila,liqueur,bourbon,scotch,grappa,ouzo,schnapps,likor,raki,chacha|cognac,armagnac,rhum,liqueur,calvados,pastis,grappa,liquore,licor,ron,wodka,likier,rakija,votka,vinjak
2209|vinegar,balsamic vinegar,apple cider vinegar,white vinegar,wine vinegar,essig,apfelessig,sirke|vinaigre,vinaigre balsamique,vinaigre de cidre,aceto,aceto balsamico,vinagre,ocet,sirce
2309|cat food,dog food,pet food,dog treat,cat treat,wet cat food,dry dog food,katzenfutter,hundefutter,dog chew,dog snack|croquettes,croquettes chat,croquettes chien,patee chat,patee pour chat,friandise chien,hrana za macke,hrana za pse,karma dla kota,karma dla psa,litiere
2402|cigarette,cigar,cigarillo,zigaretten,sigara|cigarette,cigarettes,sigarette,papierosy,cigarete
2501|salt,sea salt,table salt,iodized salt,himalayan salt,kosher salt,salz,meersalz,speisesalz,tuz|sel,sel de mer,sel fin,gros sel,fleur de sel,sale marino,sale fino,sal marina,sal de mesa,morska sol,sol morska,sol kuchenna,kuhinjska so,morska so
2828|bleach|eau de javel,lejia
2836|baking soda,bicarbonate|bicarbonate,bicarbonate de soude,bicarbonato,soda bikarbona
3004|paracetamol,ibuprofen,aspirin,cough syrup|paracetamol,ibuprofene
3005|bandage,cotton wool,adhesive bandage,plaster strip|pansement,coton hydrophile,flaster
3303|perfume,eau de parfum,eau de toilette,cologne,eau de cologne,parfum|eau de parfum,eau de toilette,parfum,eau de cologne,toaletna voda,parfem,woda toaletowa,woda perfumowana
3303||parfemska voda,toaletna voda,eau parfumee
3304|body lotion,hand cream,face cream,day cream,night cream,body cream,lip balm,lipstick,mascara,nail polish,sunscreen,foundation,moisturizer,moisturizing cream,face mask,sheet mask,eye cream,serum,face serum,face wash,facial cleanser,micellar water,body butter,body milk,skin cream,concealer,eyeliner,lip gloss,blush,eyeshadow,toner,sun lotion,after sun,gesichtscreme,handcreme,sonnencreme,korperlotion,baby powder,baby lotion,lip liner,lip liner pencil,eyeliner pencil,eyebrow pencil|creme mains,creme pour les mains,creme visage,creme de jour,creme de nuit,creme hydratante,creme solaire,lait corps,lait corporel,baume a levres,rouge a levres,vernis a ongles,masque visage,eau micellaire,fond de teint,serum visage,crema viso,crema mani,crema corpo,crema de manos,crema facial,krem do rak,krem do twarzy,krema za ruke,krema za lice,lak za nokte,ruz,maskara,mleko za telo,losion za telo,serum za lice,krema za suncanje,ruz za usne,puder,olovka za oci,maska za lice
3305|shampoo,conditioner,hair dye,hair color,hair colour,hairspray,hair spray,hair gel,hair mask,hair oil,haarshampoo,spulung,haarspray,haarfarbe,dry shampoo,sampuan,hair cream,hair serum|shampooing,shampoing,apres shampoing,apres shampooing,laque,coloration cheveux,masque cheveux,balsamo,champu,acondicionador,laca,szampon,odzywka do wlosow,farba do wlosow,sampon,farba za kosu,boja za kosu,balzam za kosu,lak za kosu,maska za kosu,gel za kosu
3306|toothpaste,mouthwash,dental floss,zahnpasta,zahncreme,mundspulung,dis macunu|dentifrice,bain de bouche,fil dentaire,dentifricio,collutorio,pasta de dientes,dentifrico,pasta do zebow,pasta za zube,vodica za usta,tecnost za ispiranje usta
3307|deodorant,antiperspirant,shaving cream,shaving foam,shaving gel,after shave,aftershave,air freshener,bath bomb,bath salt,body spray,room spray,rasierschaum,raumduft,car freshener|deodorant,mousse a raser,gel a raser,apres rasage,desodorisant,deodorante,schiuma da barba,desodorante,ambientador,dezodorant,pianka do golenia,dezodorans,pena za brijanje,osvezivac,osvezivac vazduha
3401|soap,hand soap,bar soap,liquid soap,shower gel,body wash,wet wipe,baby wipe,hand wash,seife,duschgel,feuchttucher,flussigseife,sabun,islak mendil,cleansing wipe,olive oil soap,castile soap|savon,savon liquide,gel douche,lingette,lingettes,lingettes bebe,sapone,bagnoschiuma,bagnodoccia,salviette,jabon,gel de ducha,toallitas,mydlo,zel pod prysznic,sapun,tecni sapun,gel za tusiranje,kupka,vlazne maramice,pena za kupanje,savon d alep
3402|detergent,laundry detergent,dish soap,dishwashing liquid,washing up liquid,dishwasher tablet,all purpose cleaner,glass cleaner,toilet cleaner,bathroom cleaner,stain remover,surface cleaner,laundry pod,washing powder,waschmittel,spulmittel,geschirrspultabs,reiniger,wc reiniger,deterjan,cleaner|lessive,lessive liquide,liquide vaisselle,nettoyant,tablettes lave vaisselle,detersivo,detersivo piatti,sgrassatore,detergente,lavavajillas,plyn do naczyn,proszek do prania,deterdzent,deterdzent za sudove,prasak za ves,sredstvo za ciscenje,tecnost za staklo
3406|candle,scented candle,kerze,duftkerze,mum|bougie,bougie parfumee,candela,vela,swieca,sveca
3503|gelatin,gelatine|gelatine,gelatina,zelatina
3506|glue,super glue,glue stick,kleber|colle,colla,pegamento,klej,lepak
3605|matches,match box|allumettes,fiammiferi,cerillas,zapalki,sibice
3808|insecticide,insect repellent,mosquito repellent,disinfectant,hand sanitizer|insecticide,anti moustique,insetticida,insecticida,insekticid
3809|fabric softener,fabric conditioner,weichspuler,yumusatici|adoucissant,assouplissant,ammorbidente,suavizante,plyn do plukania,omeksivac,omeksivac za ves
3923|trash bag,garbage bag,freezer bag,zip bag,sandwich bag,mullbeutel,gefrierbeutel|sac poubelle,sacs poubelle,sac congelation,sacchetti,bolsas de basura,worki na smieci,kese za smece
3924|sponge,kitchen sponge,food container,plastic cup,straw|eponge,eponges,spugna,estropajo,sundjer
4014|condom,pacifier,kondome,schnuller|preservatif,preservatifs,preservativi,preservativos,prezerwatywy,prezervativi,cucla
4818|toilet paper,paper towel,facial tissue,tissue,napkin,paper napkin,handkerchief,toilettenpapier,taschentucher,kuchenrolle,servietten,tuvalet kagidi|papier toilette,essuie tout,mouchoirs,serviettes en papier,carta igienica,fazzoletti,tovaglioli,papel higienico,servilletas,papier toaletowy,reczniki papierowe,chusteczki,toalet papir,ubrus,papirne maramice,salvete
4820|notebook,notepad|cahier,sveska
6115|sock,socken|chaussette,calze,skarpety,carape
7607|aluminum foil,aluminium foil,alufolie|papier aluminium,papier alu,folia aluminiowa,alu folija
8212|razor,razor blade,disposable razor,rasierklingen,rasierer|rasoir,lames de rasoir,rasoio,maszynka do golenia,brijac,brijaci
8506|battery,aa battery,aaa battery,alkaline battery,batterien|pile alcaline,piles,baterie,baterije
9503|toy,doll,plush,puzzle,building block,toy car,spielzeug|jouet,poupee,peluche,puzzle,giocattolo,juguete,muneca,igracka,lutka
9603|toothbrush,paint brush,broom,zahnburste,dis fircasi|brosse a dents,spazzolino,cepillo de dientes,szczoteczka do zebow,cetkica za zube,cetkica
9608|pen,ballpoint pen,marker,highlighter,gel pen,kugelschreiber|stylo,feutre,penna,boligrafo,hemijska olovka,flomaster
9609|pencil,colored pencil,crayon,bleistift,coloring pencil|crayon de couleur,crayons de couleur,matita,olovka,drvene bojice
9613|lighter,feuerzeug,cakmak|briquet,accendino,mechero,upaljac
9619|diaper,nappy,baby diaper,sanitary pad,sanitary napkin,tampon,pantyliner,panty liner,windel,windeln,damenbinden,slipeinlagen,bebek bezi|couche,couches,couches culottes,serviette hygienique,serviettes hygieniques,protege slip,tampons,pannolini,assorbenti,panales,compresas,pieluchy,pieluszki,podpaski,pelene,ulosci,dnevni ulosci,higijenski ulosci
~0808|apple,pear|pomme,poire,mela,manzana,jablka
~0805|orange,lemon,lime,grapefruit,mandarin,clementine|citron,arancia,limone,naranja,limon,pomarancze
~0806|grape|raisin,uva
~0809|peach,apricot,plum,cherry|peche,abricot,prune,cerise,pesca,albicocca,ciliegia,melocoton,cereza
~0810|strawberry,raspberry,blueberry,kiwi,pomegranate,persimmon,blackberry|fraise,framboise,myrtille,fragola,lampone,fresa,truskawki
~0807|watermelon,melon|pasteque,melone,sandia
~0804|mango,pineapple|ananas,mangue
~0702|tomato,cherry tomato|tomate,tomates cerises,pomodoro
~0703|onion,garlic,leek|oignon,ail,echalote,cipolla,aglio,cebolla
~0701|potato|pomme de terre,pommes de terre,patate,patata
~0706|carrot,beet|carotte,betterave,carota,zanahoria
~0707|cucumber|concombre,cetriolo,pepino
~0709|mushroom,champignon,spinach,zucchini,eggplant|champignon,champignons,epinard,courgette,funghi,setas
~0704|cabbage,broccoli,cauliflower|chou,brocoli,chou fleur
~0713|bean,pea|haricot,pois
~0207|chicken,turkey,duck|poulet,dinde,canard,pollo
~0201|beef,steak|boeuf,steak,manzo
~0203|pork|porc,maiale,cerdo
~0302|salmon,trout,fish|saumon,truite,poisson,salmone
1602|butter chicken,chicken curry,chicken schnitzel,chicken kebab,chicken kabab,chicken kofta,chicken roll,chicken finger,chicken popcorn,chicken tender,breaded chicken,chicken franks,beef kebab,beef kofta,kebab,kabab,meat ball|
2202|flavored water,flavoured water,strawberry drink,mango drink,fruit drink,orange drink,energy shot,mojito,cola zero,malt beverage|
1905|sandwich,cheese puff,cream biscuit,cream biscuits,rolls,bun bread,samosa|
3304|face gel,aloe vera gel,day cream,skin care,hand gel,body oil,body gel,face oil,lip care,lip oil,lip liner,nail care,nail art|crema viso,crema corpo,crema mani,krem za lice,krem za ruke,krem za telo
3305|hair serum,hair tonic,hair care,hair food,hair conditioner,hair treatment,hair dye,hair colour cream|boja za kosu,farba za kosu,maska za kosu
3402|dish wash,dishwash liquid,floor cleaner,surface cleaner,toilet cleaner,kitchen cleaner,drain cleaner,oven cleaner|
2106|whey protein isolate,protein isolate,mass gainer,pre workout,food supplement|
6911||cinija,solja za kafu
`;
